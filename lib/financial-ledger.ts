import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { shiftDays } from "./dates";
import { marginForSale, PRICE_TABLE, quoteFees, showcaseFundExtraCents, type PayMethod } from "./fees";
import { recordRiskOnReceipt } from "./risk";
import { commissionCents } from "./marketplace";
import { commissionPlanForCharge, recordAffiliateCommission, reverseAffiliateCommission } from "./marketplace-db";
import { charges, courtesies, financialEntries, organizations, platformSettings } from "./schema";

// Registro financeiro append-only (fundação de confiança, spec v2).
// Cada recebimento vira um lançamento imutável: bruto, taxa do processador, taxa da plataforma,
// líquido e a data explícita em que o dinheiro fica disponível (availableOn). Nada é editado nem
// apagado depois: estorno é um lançamento novo, com valores negativos, apontando para o original.
// É daqui que saem "quanto tenho, quando cai, quanto ganhei" sem depender de saldo de terceiros.

export type FinancialEntry = typeof financialEntries.$inferSelect;

const METHOD: Record<string, PayMethod> = { Pix: "pix", Boleto: "boleto", "Cartão": "cartao" };

// Só o recebimento que passou pelo processador paga taxa e espera o prazo de liberação.
// Dinheiro recebido por fora (manual, transferência, Pix direto) é do lojista na hora, sem taxa nossa.
export function isProcessorReceipt(idempotencyKey: string | null | undefined): boolean {
  return Boolean(idempotencyKey?.startsWith("asaas:") && !idempotencyKey.endsWith(":dinheiro"));
}

export function availableOnFor(method: string, paidOn: string, viaProcessor: boolean): string {
  if (!viaProcessor) return paidOn;
  const payMethod = METHOD[method];
  if (payMethod === "boleto") return shiftDays(paidOn, PRICE_TABLE.processor.boletoSettlementDays);
  if (payMethod === "cartao") return shiftDays(paidOn, PRICE_TABLE.processor.cardSettlementDays);
  return paidOn;
}

function ruleFor(method: string, viaProcessor: boolean): string {
  if (!viaProcessor) return "Recebido por fora da plataforma: disponível no dia, sem taxa.";
  if (method === "Cartão") return `Cartão: líquido disponível em ${PRICE_TABLE.processor.cardSettlementDays} dias, taxa da tabela ${PRICE_TABLE.version}.`;
  if (method === "Boleto") return `Boleto: líquido disponível em ${PRICE_TABLE.processor.boletoSettlementDays} dia útil, taxa da tabela ${PRICE_TABLE.version}.`;
  return `Pix: líquido disponível após confirmação do meio, sujeito a KYC/risco/disputa, taxa da tabela ${PRICE_TABLE.version}.`;
}

// A margem do extrato é a mesma do split: a configurada na plataforma, zerada em cortesia.
// Cotar pela margem padrão enquanto o split usa a configurada divergia o extrato do repasse.
async function marginOf(db: DB, organizationId: string, paidOn: string, showcaseAffiliate = false): Promise<{ marginBp: number; marginFixedCents: number }> {
  const [courtesy] = await db.select({ endsOn: courtesies.endsOn }).from(courtesies).where(eq(courtesies.organizationId, organizationId));
  if (courtesy && (!courtesy.endsOn || paidOn <= courtesy.endsOn)) return { marginBp: 0, marginFixedCents: 0 };
  const [settings] = await db
    .select({ marginBp: platformSettings.marginBp, marginFixedCents: platformSettings.marginFixedCents })
    .from(platformSettings)
    .where(eq(platformSettings.id, "default"));
  return marginForSale(settings ?? { marginBp: PRICE_TABLE.platform.marginBp, marginFixedCents: PRICE_TABLE.platform.marginFixedCents }, showcaseAffiliate);
}

type FeeSplit = { processorFeeCents: number; platformFeeCents: number; priceTableVersion: string };

// Cartão parcelado: a cotação (e o split) é da VENDA inteira — taxa fixa uma vez só e antecipação
// incluída. Lançar cada parcela como venda avulsa repetia as taxas fixas por parcela e deixava a
// antecipação fora do extrato, prometendo ao lojista mais do que o split manda. Aqui a cotação do
// total é rateada entre as parcelas proporcionalmente ao bruto de cada uma, com arredondamento
// acumulado: a soma das parcelas fecha centavo a centavo com o total cotado.
// Composição: processamento + antecipação financeira são custo do processador; margem +
// antecipação da plataforma são taxa da plataforma.
async function installmentFees(
  db: DB,
  organizationId: string,
  input: { chargeId: string; amountCents: number; installments: number | null },
  margin: { marginBp: number; marginFixedCents: number },
): Promise<FeeSplit | null> {
  const count = input.installments ?? 1;
  if (count <= 1) return null;
  const [charge] = await db
    .select()
    .from(charges)
    .where(and(eq(charges.id, input.chargeId), eq(charges.organizationId, organizationId)));
  // Só parcela paga inteira de venda parcelada entra no rateio; pagamento parcial segue a cotação avulsa.
  if (!charge?.saleId || charge.number == null || input.amountCents !== charge.amountCents) return null;
  const rows = await db
    .select()
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, charge.saleId), ne(charges.status, "cancelada")))
    .orderBy(asc(charges.number));
  if (rows.length !== count || rows.some((row, index) => row.number !== index + 1)) return null;
  const totalGross = rows.reduce((sum, row) => sum + row.amountCents, 0);
  if (totalGross <= input.amountCents) return null;
  const quote = quoteFees({ grossCents: totalGross, method: "cartao", installments: count, anticipate: true, ...margin });
  const before = rows.filter((row) => (row.number ?? 0) < (charge.number ?? 0)).reduce((sum, row) => sum + row.amountCents, 0);
  const through = before + input.amountCents;
  const share = (totalFee: number) => Math.round((totalFee * through) / totalGross) - Math.round((totalFee * before) / totalGross);
  return {
    processorFeeCents: share(quote.asaasCents + quote.anticipationFinancialCents),
    platformFeeCents: share(quote.platformCents + quote.anticipationPlatformCents),
    priceTableVersion: quote.priceTableVersion,
  };
}

export async function recordPaymentEntry(
  db: DB,
  organizationId: string,
  input: {
    chargeId: string;
    paymentId: string;
    amountCents: number;
    lateFeeCents: number;
    paidOn: string;
    method: string;
    installments: number | null;
    idempotencyKey: string | null;
  },
): Promise<void> {
  const viaProcessor = isProcessorReceipt(input.idempotencyKey);
  const payMethod = METHOD[input.method];
  // A taxa incide sobre o principal; multa/juros de atraso são do lojista e entram inteiros no líquido.
  const commissionPlanEarly = viaProcessor ? await commissionPlanForCharge(db, input.chargeId) : null;
  const margin = viaProcessor && payMethod ? await marginOf(db, organizationId, input.paidOn, Boolean(commissionPlanEarly)) : null;
  const parceled = margin && payMethod === "cartao" ? await installmentFees(db, organizationId, input, margin) : null;
  const quote = !parceled && margin && payMethod
    ? quoteFees({ grossCents: input.amountCents, method: payMethod, installments: input.installments ?? 1, ...margin })
    : null;
  const grossCents = input.amountCents + input.lateFeeCents;
  const processorFeeCents = parceled?.processorFeeCents ?? quote?.asaasCents ?? 0;
  const platformFeeCents = parceled?.platformFeeCents ?? quote?.platformCents ?? 0;
  // Afiliado: comissão sobre o líquido (sem multa/juros, que são do lojista).
  // Parcelado rateia a comissão total com arredondamento acumulado, igual ao split.
  const commissionPlan = commissionPlanEarly;
  let affiliateCents = 0;
  if (commissionPlan && margin && payMethod) {
    const netBeforeCommission = input.amountCents - processorFeeCents - platformFeeCents;
    if (parceled && commissionPlan.totalGrossCents > input.amountCents) {
      const totalQuote = quoteFees({ grossCents: commissionPlan.totalGrossCents, method: "cartao", installments: commissionPlan.installments, anticipate: true, ...margin });
      const totalCommission = commissionCents(totalQuote.netCents, commissionPlan.commissionBp);
      const share = (gross: number) => Math.round((totalCommission * gross) / commissionPlan.totalGrossCents);
      affiliateCents = share(commissionPlan.throughGrossCents) - share(commissionPlan.beforeGrossCents);
    } else {
      affiliateCents = commissionCents(netBeforeCommission, commissionPlan.commissionBp);
    }
    affiliateCents = Math.max(0, Math.min(affiliateCents, Math.max(0, netBeforeCommission)));
  }
  const [inserted] = await db
    .insert(financialEntries)
    .values({
      id: randomUUID(),
      organizationId,
      chargeId: input.chargeId,
      paymentId: input.paymentId,
      kind: "recebimento",
      method: input.method,
      grossCents,
      processorFeeCents,
      platformFeeCents,
      netCents: grossCents - processorFeeCents - platformFeeCents - affiliateCents,
      occurredOn: input.paidOn,
      availableOn: availableOnFor(input.method, input.paidOn, viaProcessor),
      priceTableVersion: parceled?.priceTableVersion ?? quote?.priceTableVersion ?? "",
      reason: affiliateCents > 0 ? "Recebimento confirmado; líquido já descontada a comissão do afiliado indicada no extrato de comissões." : viaProcessor ? "Recebimento confirmado pelo processador." : "Recebimento registrado pelo lojista.",
      rule: ruleFor(input.method, viaProcessor),
      reversesEntryId: null,
      sourceKey: `pagamento:${input.paymentId}`,
      createdAt: new Date().toISOString(),
    })
    .onConflictDoNothing({ target: [financialEntries.organizationId, financialEntries.sourceKey] })
    .returning({ id: financialEntries.id });
  // Risco/fundo nascem com o recebimento: 20% do markup vai ao fundo e conta nova no cartão
  // ganha retenção declarada por venda. Replay não duplica (só quando o lançamento é novo).
  if (inserted && viaProcessor) {
    if (commissionPlan && affiliateCents > 0) {
      await recordAffiliateCommission(db, commissionPlan, {
        chargeId: input.chargeId, paymentId: input.paymentId, grossCents: input.amountCents,
        processorFeeCents, platformFeeCents,
        netCents: input.amountCents - processorFeeCents - platformFeeCents,
        commissionCents: affiliateCents, paidOn: input.paidOn, method: input.method,
      });
    }
    const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
    if (org) {
      await recordRiskOnReceipt(db, org, {
        chargeId: input.chargeId,
        paymentId: input.paymentId,
        method: input.method,
        netCents: grossCents - processorFeeCents - platformFeeCents - affiliateCents,
        platformFeeCents,
        fundExtraCents: commissionPlan && payMethod ? showcaseFundExtraCents(input.amountCents, payMethod) : 0,
        paidOn: input.paidOn,
      });
    }
  }
}

// Estorno: um lançamento negativo por recebimento desfeito, nunca edição do original.
// O líquido sai no dia do estorno (availableOn = dia do estorno), mesmo que o original ainda fosse liberar.
export async function recordReversalEntries(
  db: DB,
  organizationId: string,
  paymentIds: string[],
  reversedOn: string,
): Promise<void> {
  if (paymentIds.length === 0) return;
  const originals = await db
    .select()
    .from(financialEntries)
    .where(
      and(
        eq(financialEntries.organizationId, organizationId),
        eq(financialEntries.kind, "recebimento"),
        inArray(financialEntries.paymentId, paymentIds),
      ),
    );
  for (const original of originals) {
    // Trava anti-duplo reembolso+chargeback: se a mediação já reembolsou parte (ou
    // tudo) deste recebimento, o estorno que chega depois (webhook de chargeback/
    // refund) só debita o que ainda falta do bruto — nunca devolve duas vezes.
    // Sem mediação anterior, o comportamento é o de sempre: reverso integral do líquido.
    const prior = await db
      .select()
      .from(financialEntries)
      .where(
        and(
          eq(financialEntries.organizationId, organizationId),
          eq(financialEntries.kind, "estorno"),
          eq(financialEntries.paymentId, original.paymentId),
        ),
      );
    const mediated = prior.filter((row) => row.sourceKey.startsWith("mediacao:"));
    const alreadyRefunded = mediated.reduce((sum, row) => sum - row.grossCents, 0);
    if (mediated.length > 0 && alreadyRefunded >= original.grossCents) continue;
    const remainingGross = mediated.length > 0 ? original.grossCents - alreadyRefunded : null;
    await db
      .insert(financialEntries)
      .values({
        id: randomUUID(),
        organizationId,
        chargeId: original.chargeId,
        paymentId: original.paymentId,
        kind: "estorno",
        method: original.method,
        grossCents: remainingGross != null ? -remainingGross : -original.grossCents,
        processorFeeCents: remainingGross != null ? 0 : -original.processorFeeCents,
        platformFeeCents: remainingGross != null ? 0 : -original.platformFeeCents,
        netCents: remainingGross != null ? -remainingGross : -original.netCents,
        occurredOn: reversedOn,
        availableOn: reversedOn,
        priceTableVersion: original.priceTableVersion,
        reason:
          remainingGross != null
            ? "Estorno do restante após reembolso da mediação: só o que ainda não voltou ao comprador, sem devolver duas vezes. Markup e custo do processador desta parte ficam com o lojista."
            : "Estorno do recebimento: o valor volta e vira saldo a compensar do lojista.",
        rule: "Correção é lançamento reverso; o lançamento original fica como estava.",
        reversesEntryId: original.id,
        sourceKey: `estorno:${original.paymentId}`,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing({ target: [financialEntries.organizationId, financialEntries.sourceKey] });
  }
  for (const paymentId of paymentIds) {
    await reverseAffiliateCommission(db, paymentId, reversedOn, "Comissão debitada: venda reembolsada ou contestada (chargeback).");
  }
}

export async function listFinancialEntries(db: DB, organizationId: string, limit = 100): Promise<FinancialEntry[]> {
  return db
    .select()
    .from(financialEntries)
    .where(eq(financialEntries.organizationId, organizationId))
    .orderBy(asc(financialEntries.availableOn), asc(financialEntries.createdAt))
    .limit(limit);
}

export type ReceivablesForecast = {
  availableNowCents: number;
  next7Cents: number;
  next30Cents: number;
  next60Cents: number;
  next90Cents: number;
  byDate: { availableOn: string; netCents: number }[];
};

// Previsão por data explícita: quanto já está disponível e quanto cai em 7/30/60/90 dias (acumulado).
export async function receivablesForecast(db: DB, organizationId: string, today: string): Promise<ReceivablesForecast> {
  const rows = await db
    .select({
      availableOn: financialEntries.availableOn,
      netCents: sql<number>`coalesce(sum(${financialEntries.netCents}), 0)::int`,
    })
    .from(financialEntries)
    .where(eq(financialEntries.organizationId, organizationId))
    .groupBy(financialEntries.availableOn)
    .orderBy(asc(financialEntries.availableOn));
  const byDate = rows.map((row) => ({ availableOn: row.availableOn, netCents: Number(row.netCents) }));
  const upTo = (date: string) => byDate.filter((row) => row.availableOn <= date).reduce((sum, row) => sum + row.netCents, 0);
  return {
    availableNowCents: upTo(today),
    next7Cents: upTo(shiftDays(today, 7)),
    next30Cents: upTo(shiftDays(today, 30)),
    next60Cents: upTo(shiftDays(today, 60)),
    next90Cents: upTo(shiftDays(today, 90)),
    byDate: byDate.filter((row) => row.availableOn > today),
  };
}
