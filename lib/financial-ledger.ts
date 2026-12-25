import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { shiftDays } from "./dates";
import { PRICE_TABLE, quoteFees, type PayMethod } from "./fees";
import { recordRiskOnReceipt } from "./risk";
import { financialEntries, organizations } from "./schema";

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
  const quote = viaProcessor && payMethod
    ? quoteFees({ grossCents: input.amountCents, method: payMethod, installments: input.installments ?? 1 })
    : null;
  const grossCents = input.amountCents + input.lateFeeCents;
  const processorFeeCents = quote?.asaasCents ?? 0;
  const platformFeeCents = quote?.platformCents ?? 0;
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
      netCents: grossCents - processorFeeCents - platformFeeCents,
      occurredOn: input.paidOn,
      availableOn: availableOnFor(input.method, input.paidOn, viaProcessor),
      priceTableVersion: quote?.priceTableVersion ?? "",
      reason: viaProcessor ? "Recebimento confirmado pelo processador." : "Recebimento registrado pelo lojista.",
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
    const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
    if (org) {
      await recordRiskOnReceipt(db, org, {
        chargeId: input.chargeId,
        paymentId: input.paymentId,
        method: input.method,
        netCents: grossCents - processorFeeCents - platformFeeCents,
        platformFeeCents,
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
