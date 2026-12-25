import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { normalizeEmail } from "./auth";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { cancelLinkSaleOnRefund } from "./ledger";
import { cents } from "./money";
import { enqueueOutbox } from "./outbox";
import { platformClient } from "./platform-settings";
import { decideRefundMediation, refundMoneySplit, type RefundReason } from "./refund-mediation";
import {
  catalogItems,
  charges,
  clients,
  disputes,
  financialEntries,
  organizations,
  payments,
  refundRequests,
  saleItems,
  sales,
  type RefundRequestStatus,
} from "./schema";

// Fila de mediação de cancelamento/reembolso, ponta a ponta mínima:
// comprador pede -> lojista tem 24h (arrependimento legal) ou 72h úteis
// (garantia/defeito/política) -> aprova, discorda com defesa ou não responde.
// Sem resposta no arrependimento legal (ou recusando o que a lei manda), a
// plataforma reembolsa e debita o lojista: markup devolvido só no arrependimento
// legal, custo do processador sempre do lojista. Garantia sem acordo vira
// mediação com prova, sem reembolso automático. O débito entra no ledger como
// estorno com data de hoje: saldo negativo bloqueia saque (lib/risk.ts) e as
// próximas vendas compensam. Chargeback em aberto trava a execução para o
// comprador nunca receber duas vezes pelo mesmo dinheiro.

export type RefundRequest = typeof refundRequests.$inferSelect;

export const REFUND_REASON_LABEL: Record<RefundReason, string> = {
  arrependimento: "Arrependimento (7 dias)",
  garantia: "Garantia",
  defeito: "Defeito",
  "politica-lojista": "Política da loja",
};

export const REFUND_STATUS_LABEL: Record<RefundRequestStatus, string> = {
  aguardando_lojista: "Aguardando o lojista",
  mediacao_com_prova: "Mediação com prova",
  processando_reembolso: "Reembolsando",
  reembolsado: "Reembolsado",
  encerrado: "Encerrado",
};

const OPEN_STATUSES: RefundRequestStatus[] = ["aguardando_lojista", "mediacao_com_prova", "processando_reembolso"];

// Quem executa o reembolso no processador. Injetável para teste; o padrão usa
// o Asaas da plataforma. Sem cobrança no processador não há reembolso pela
// plataforma: o lojista devolve por fora e registra (limitação declarada).
export type RefundExecutor = (input: {
  requestId: string;
  organizationId: string;
  chargeId: string;
  asaasPaymentId: string | null;
  amountCents: number;
  description: string;
}) => Promise<void>;

export function asaasRefundExecutor(db: DB, fetchImpl?: typeof fetch): RefundExecutor {
  return async (input) => {
    if (!input.asaasPaymentId) {
      throw new DomainError(
        "Esta venda não passou pelo processador: o reembolso é manual do lojista, fora da plataforma. Registre a defesa/devolução na fila.",
      );
    }
    const { client } = await platformClient(db, fetchImpl);
    await client.refundPayment(input.asaasPaymentId, input.description, cents(input.amountCents));
  };
}

async function snapshotOf(db: DB, organizationId: string, chargeId: string) {
  const [charge] = await db
    .select()
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), eq(charges.id, chargeId)));
  if (!charge) throw new DomainError("Compra não encontrada.");
  if (charge.paidCents <= 0) throw new DomainError("Não há saldo pago a reembolsar nesta compra (não paga ou já reembolsada).");
  const [client] = await db.select().from(clients).where(eq(clients.id, charge.clientId));
  const [sale] = charge.saleId ? await db.select().from(sales).where(eq(sales.id, charge.saleId)) : [];
  const entries = await db
    .select()
    .from(financialEntries)
    .where(
      and(
        eq(financialEntries.organizationId, organizationId),
        eq(financialEntries.chargeId, chargeId),
        eq(financialEntries.kind, "recebimento"),
      ),
    )
    .orderBy(asc(financialEntries.createdAt));
  const entry = entries[0] ?? null;
  const items = sale
    ? await db.select().from(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, sale.id)))
    : [];
  let productKind = "";
  for (const item of items) {
    if (!item.catalogItemId) continue;
    const [catalog] = await db.select().from(catalogItems).where(eq(catalogItems.id, item.catalogItemId));
    if (catalog?.format) {
      productKind = catalog.format;
      break;
    }
  }
  if (!productKind && items[0]) productKind = items[0].kind === "servico" ? "servico" : "fisico";
  return { charge, client, sale, entry, productKind };
}

// Quanto já voltou ao comprador nesta cobrança: reembolsos da mediação +
// estornos do ledger (chargeback/refund do processador). É o teto anti-duplo.
async function alreadyRefundedCents(db: DB, organizationId: string, chargeId: string): Promise<number> {
  const mediated = await db
    .select({ total: sql<number>`coalesce(sum(${refundRequests.refundedCents}), 0)::int` })
    .from(refundRequests)
    .where(and(eq(refundRequests.organizationId, organizationId), eq(refundRequests.chargeId, chargeId)));
  const reversed = await db
    .select()
    .from(financialEntries)
    .where(
      and(
        eq(financialEntries.organizationId, organizationId),
        eq(financialEntries.chargeId, chargeId),
        eq(financialEntries.kind, "estorno"),
      ),
    );
  // Estorno da mediação já está contado no pedido; aqui só o de fora (chargeback).
  const outside = reversed
    .filter((row) => !row.sourceKey.startsWith("mediacao:"))
    .reduce((sum, row) => sum - row.grossCents, 0);
  return Number(mediated[0]?.total ?? 0) + outside;
}

export type RequestRefundInput = {
  organizationId: string;
  chargeId: string;
  buyerEmail: string;
  reason: RefundReason;
  description?: string;
  // Parcial permitido; sem valor, pede o restante ainda não reembolsado.
  amountCents?: number;
  // Início dos 7 dias: recebimento. Sem isso, a data do pagamento.
  receivedAt?: Date;
  digitalConsumed?: boolean;
  now?: Date;
};

export async function requestRefund(db: DB, input: RequestRefundInput): Promise<RefundRequest> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.buyerEmail);
  const { charge, client, sale, entry, productKind } = await snapshotOf(db, input.organizationId, input.chargeId);
  if (!client || normalizeEmail(client.email) !== email) {
    throw new DomainError("Compra não encontrada para este e-mail.");
  }
  // Um pedido aberto por cobrança: clique duplo/retry devolve o mesmo pedido.
  const [open] = await db
    .select()
    .from(refundRequests)
    .where(
      and(
        eq(refundRequests.organizationId, input.organizationId),
        eq(refundRequests.chargeId, input.chargeId),
        inArray(refundRequests.status, OPEN_STATUSES),
      ),
    )
    .orderBy(desc(refundRequests.createdAt));
  if (open) return open;

  const grossCents = entry?.grossCents ?? charge.paidCents;
  const already = await alreadyRefundedCents(db, input.organizationId, input.chargeId);
  const remaining = grossCents - already;
  if (remaining <= 0) throw new DomainError("Esta compra já foi reembolsada integralmente.");
  const amountCents = input.amountCents ?? remaining;
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > remaining) {
    throw new DomainError("O valor do reembolso precisa ser maior que zero e no máximo o restante pago.");
  }
  const receivedAt = input.receivedAt ?? new Date(`${charge.paidOn ?? sale?.soldOn ?? now.toISOString().slice(0, 10)}T12:00:00Z`);
  const decision = decideRefundMediation({
    reason: input.reason,
    requestedAt: now,
    receivedAt,
    merchantAction: null,
    now,
  });
  const status: RefundRequestStatus = decision.state === "mediacao-com-prova" ? "mediacao_com_prova" : "aguardando_lojista";
  const id = randomUUID();
  const stamp = now.toISOString();
  const [row] = await db
    .insert(refundRequests)
    .values({
      id,
      organizationId: input.organizationId,
      chargeId: charge.id,
      saleId: charge.saleId,
      clientId: charge.clientId,
      paymentId: entry?.paymentId ?? "",
      buyerEmail: email,
      reason: input.reason,
      description: (input.description ?? "").trim().slice(0, 2000),
      status,
      amountCents,
      grossCents,
      processorFeeCents: entry?.processorFeeCents ?? 0,
      platformFeeCents: entry?.platformFeeCents ?? 0,
      netCents: entry?.netCents ?? grossCents,
      productKind,
      digitalConsumed: Boolean(input.digitalConsumed),
      returnStatus: productKind === "fisico" ? "aguardando_devolucao" : "nao_aplicavel",
      legalRegret: decision.legalRegret,
      requestedAt: stamp,
      receivedAt: receivedAt.toISOString(),
      merchantDeadlineAt: decision.merchantDeadlineAt?.toISOString() ?? null,
      decisionNote: decision.reason,
      sourceKey: `pedido:${charge.id}:${stamp}`,
      createdAt: stamp,
      updatedAt: stamp,
    })
    .returning();
  await enqueueOutbox(db, {
    organizationId: input.organizationId,
    topic: "mediacao.pedido",
    dedupeKey: id,
    payload: { requestId: id, chargeId: charge.id, reason: input.reason, amountCents, merchantDeadlineAt: row.merchantDeadlineAt },
    now,
  });
  return row;
}

async function loadRequest(db: DB, organizationId: string, requestId: string): Promise<RefundRequest> {
  const [row] = await db
    .select()
    .from(refundRequests)
    .where(and(eq(refundRequests.organizationId, organizationId), eq(refundRequests.id, requestId)));
  if (!row) throw new DomainError("Pedido de cancelamento não encontrado.");
  return row;
}

// Executa o reembolso uma única vez: reserva o pedido (processando) numa
// transação com trava na cobrança, chama o processador fora da transação e
// só então lança o débito no ledger. Falha do processador devolve o pedido
// ao estado anterior, sem lançamento — nunca débito sem reembolso.
export async function executeRefund(
  db: DB,
  organizationId: string,
  requestId: string,
  options: { now?: Date; amountCents?: number; executor?: RefundExecutor; note?: string } = {},
): Promise<RefundRequest> {
  const now = options.now ?? new Date();
  const executor = options.executor ?? asaasRefundExecutor(db);
  const reserved = await db.transaction(async (tx) => {
    const database = tx as DB;
    const [request] = await database
      .select()
      .from(refundRequests)
      .where(and(eq(refundRequests.organizationId, organizationId), eq(refundRequests.id, requestId)))
      .for("update");
    if (!request) throw new DomainError("Pedido de cancelamento não encontrado.");
    if (request.status === "reembolsado") return { request, alreadyDone: true as const };
    if (request.status === "processando_reembolso") {
      throw new DomainError("Este reembolso já está sendo processado.");
    }
    if (request.status === "encerrado") throw new DomainError("Este pedido já foi encerrado.");
    const [charge] = await database
      .select()
      .from(charges)
      .where(and(eq(charges.organizationId, organizationId), eq(charges.id, request.chargeId)))
      .for("update");
    if (!charge) throw new DomainError("Compra não encontrada.");
    // Chargeback em aberto na mesma cobrança: o emissor pode devolver ao
    // comprador; reembolsar junto pagaria duas vezes. Pausa com motivo visível.
    const openDisputes = await database
      .select()
      .from(disputes)
      .where(
        and(
          eq(disputes.organizationId, organizationId),
          eq(disputes.chargeId, request.chargeId),
          inArray(disputes.status, ["aberta", "defesa_enviada"]),
        ),
      );
    if (openDisputes.length > 0) {
      const [paused] = await database
        .update(refundRequests)
        .set({
          status: "mediacao_com_prova",
          decisionNote:
            "Chargeback em aberto nesta compra: reembolso pausado para o comprador não receber duas vezes. Ao encerrar a disputa, a mediação retoma pelo restante.",
          updatedAt: now.toISOString(),
        })
        .where(eq(refundRequests.id, requestId))
        .returning();
      return { request: paused, blocked: true as const };
    }
    const already = await alreadyRefundedCents(database, organizationId, request.chargeId);
    const wanted = options.amountCents ?? request.amountCents;
    if (!Number.isInteger(wanted) || wanted <= 0) throw new DomainError("Informe o valor do reembolso.");
    const priorMarkup = await database
      .select({ total: sql<number>`coalesce(sum(${refundRequests.markupReturnedCents}), 0)::int` })
      .from(refundRequests)
      .where(and(eq(refundRequests.organizationId, organizationId), eq(refundRequests.chargeId, request.chargeId)));
    const split = refundMoneySplit({
      grossCents: request.grossCents,
      processorFeeCents: request.processorFeeCents,
      platformFeeCents: request.platformFeeCents,
      refundCents: wanted,
      returnMarkup: request.legalRegret,
      alreadyRefundedCents: already,
      alreadyMarkupReturnedCents: Number(priorMarkup[0]?.total ?? 0),
    });
    if (split.refundCents <= 0) {
      const [closed] = await database
        .update(refundRequests)
        .set({
          status: "encerrado",
          decisionNote: "Nada a reembolsar: o valor já voltou ao comprador (reembolso ou chargeback anterior).",
          decidedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        })
        .where(eq(refundRequests.id, requestId))
        .returning();
      return { request: closed, blocked: true as const };
    }
    const [claimed] = await database
      .update(refundRequests)
      .set({ status: "processando_reembolso", updatedAt: now.toISOString() })
      .where(eq(refundRequests.id, requestId))
      .returning();
    return { request: claimed, charge, split, previousStatus: request.status };
  });
  if ("alreadyDone" in reserved || "blocked" in reserved) return reserved.request;

  const { request, charge, split, previousStatus } = reserved;
  try {
    await executor({
      requestId: request.id,
      organizationId,
      chargeId: request.chargeId,
      asaasPaymentId: charge.asaasPaymentId,
      amountCents: split.refundCents,
      description: `Reembolso mediação ${request.id} (${REFUND_REASON_LABEL[request.reason as RefundReason] ?? request.reason})`,
    });
  } catch (error) {
    await db
      .update(refundRequests)
      .set({
        status: previousStatus,
        decisionNote: `Falha ao reembolsar no processador: ${error instanceof Error ? error.message : "erro desconhecido"} Nenhum débito foi lançado.`,
        updatedAt: now.toISOString(),
      })
      .where(eq(refundRequests.id, requestId));
    throw error instanceof DomainError ? error : new DomainError("Não foi possível reembolsar agora. Nenhum débito foi lançado; tente de novo.");
  }

  const today = now.toISOString().slice(0, 10);
  const done = await db.transaction(async (tx) => {
    const database = tx as DB;
    const [entry] = request.paymentId
      ? await database
          .select()
          .from(financialEntries)
          .where(
            and(
              eq(financialEntries.organizationId, organizationId),
              eq(financialEntries.paymentId, request.paymentId),
              eq(financialEntries.kind, "recebimento"),
            ),
          )
      : [];
    // Débito do lojista no ledger, disponível hoje: se já sacou e não há saldo,
    // vira saldo negativo visível, bloqueia saque e compensa nas próximas vendas.
    await database
      .insert(financialEntries)
      .values({
        id: randomUUID(),
        organizationId,
        chargeId: request.chargeId,
        paymentId: request.paymentId || request.id,
        kind: "estorno",
        method: entry?.method ?? charge.method,
        grossCents: -split.refundCents,
        processorFeeCents: 0,
        platformFeeCents: -split.markupReturnedCents,
        netCents: -split.merchantDebitCents,
        occurredOn: today,
        availableOn: today,
        priceTableVersion: entry?.priceTableVersion ?? "",
        reason: request.legalRegret
          ? `Reembolso de arrependimento legal pela mediação: comprador recebe integral, markup da plataforma devolvido e custo do processador (${split.processorCostCents} centavos) do lojista.`
          : `Reembolso pela mediação (${request.reason}): comprador recebe o valor, markup da plataforma fica e custo do processador (${split.processorCostCents} centavos) do lojista.`,
        rule: "Débito do lojista = reembolso - markup devolvido. Sem saldo, vira dívida a compensar e bloqueia saque.",
        reversesEntryId: entry?.id ?? null,
        sourceKey: `mediacao:${request.id}`,
        createdAt: now.toISOString(),
      })
      .onConflictDoNothing({ target: [financialEntries.organizationId, financialEntries.sourceKey] });
    const paidCents = Math.max(0, charge.paidCents - split.refundCents);
    await database
      .update(charges)
      .set({ paidCents, status: paidCents === 0 ? "cancelada" : charge.status })
      .where(eq(charges.id, charge.id));
    if (paidCents === 0 && request.paymentId) {
      await database.update(payments).set({ reversedAt: now.toISOString() }).where(eq(payments.id, request.paymentId));
    }
    const [updated] = await database
      .update(refundRequests)
      .set({
        status: "reembolsado",
        refundedCents: split.refundCents,
        merchantDebitCents: split.merchantDebitCents,
        markupReturnedCents: split.markupReturnedCents,
        processorCostCents: split.processorCostCents,
        decisionNote:
          options.note ??
          (request.legalRegret
            ? "Reembolsado integral ao comprador; markup devolvido, custo do processador debitado do lojista."
            : "Reembolsado ao comprador; débito do lojista lançado no financeiro."),
        decidedAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })
      .where(eq(refundRequests.id, requestId))
      .returning();
    await enqueueOutbox(database, {
      organizationId,
      topic: "mediacao.reembolsado",
      dedupeKey: request.id,
      payload: {
        requestId: request.id,
        chargeId: request.chargeId,
        refundedCents: split.refundCents,
        merchantDebitCents: split.merchantDebitCents,
        markupReturnedCents: split.markupReturnedCents,
      },
      now,
    });
    return updated;
  });
  if (charge.saleId) await cancelLinkSaleOnRefund(db, organizationId, charge.saleId).catch(() => undefined);
  return done;
}

// Resposta do lojista: aprova (reembolsa já, total ou parcial), ou discorda com
// defesa. No arrependimento legal a discordância fica registrada mas não trava
// o comprador; nos demais motivos vira mediação com prova.
export async function respondRefund(
  db: DB,
  organizationId: string,
  requestId: string,
  input: { action: "aprovou" | "recusou"; note?: string; amountCents?: number; now?: Date; executor?: RefundExecutor },
): Promise<RefundRequest> {
  const now = input.now ?? new Date();
  const request = await loadRequest(db, organizationId, requestId);
  if (request.status === "reembolsado" || request.status === "encerrado") {
    throw new DomainError("Este pedido já foi encerrado.");
  }
  const note = (input.note ?? "").trim().slice(0, 2000);
  await db
    .update(refundRequests)
    .set({ merchantAction: input.action, merchantNote: note, merchantRespondedAt: now.toISOString(), updatedAt: now.toISOString() })
    .where(eq(refundRequests.id, requestId));
  if (input.action === "aprovou") {
    return executeRefund(db, organizationId, requestId, { now, amountCents: input.amountCents, executor: input.executor });
  }
  const decision = decideRefundMediation({
    reason: request.reason as RefundReason,
    requestedAt: new Date(request.requestedAt),
    receivedAt: new Date(request.receivedAt),
    merchantAction: "recusou",
    now,
  });
  if (decision.state === "reembolsar-agora") {
    return executeRefund(db, organizationId, requestId, {
      now,
      executor: input.executor,
      note: `Lojista discordou${note ? ` (${note})` : ""}, mas arrependimento legal não depende de aprovação: plataforma reembolsou e debitou o lojista.`,
    });
  }
  const [updated] = await db
    .update(refundRequests)
    .set({
      status: "mediacao_com_prova",
      decisionNote: `${decision.reason}${request.digitalConsumed ? " Produto digital consta como consumido: entra como prova na mediação." : ""}`,
      updatedAt: now.toISOString(),
    })
    .where(eq(refundRequests.id, requestId))
    .returning();
  await enqueueOutbox(db, {
    organizationId,
    topic: "mediacao.defesa",
    dedupeKey: requestId,
    payload: { requestId, chargeId: request.chargeId, note },
    now,
  });
  return updated;
}

export type DueRefundReport = { refunded: number; mediation: number; blocked: number; failed: number };

// Relógio da fila (cron): prazo vencido sem resposta. Arrependimento legal
// reembolsa e debita; garantia/defeito/política vira mediação com prova.
export async function processDueRefundRequests(
  db: DB,
  options: { now?: Date; executor?: RefundExecutor; limit?: number } = {},
): Promise<DueRefundReport> {
  const now = options.now ?? new Date();
  const due = await db
    .select()
    .from(refundRequests)
    .where(
      and(
        eq(refundRequests.status, "aguardando_lojista"),
        sql`${refundRequests.merchantDeadlineAt} is not null and ${refundRequests.merchantDeadlineAt} <= ${now.toISOString()}`,
      ),
    )
    .orderBy(asc(refundRequests.merchantDeadlineAt))
    .limit(options.limit ?? 50);
  const report: DueRefundReport = { refunded: 0, mediation: 0, blocked: 0, failed: 0 };
  for (const request of due) {
    const decision = decideRefundMediation({
      reason: request.reason as RefundReason,
      requestedAt: new Date(request.requestedAt),
      receivedAt: new Date(request.receivedAt),
      merchantAction: null,
      now,
    });
    try {
      if (decision.state === "reembolsar-agora") {
        const done = await executeRefund(db, request.organizationId, request.id, {
          now,
          executor: options.executor,
          note: "Lojista não respondeu em 24 horas no arrependimento legal: plataforma reembolsou integral e debitou o lojista.",
        });
        if (done.status === "reembolsado") report.refunded += 1;
        else report.blocked += 1;
      } else {
        await db
          .update(refundRequests)
          .set({ status: "mediacao_com_prova", decisionNote: decision.reason, updatedAt: now.toISOString() })
          .where(eq(refundRequests.id, request.id));
        report.mediation += 1;
      }
    } catch {
      report.failed += 1;
    }
  }
  return report;
}

// Registro da devolução física: não desfaz reembolso já feito; fica como prova
// e, se não devolvido, como registro para o lojista cobrar o produto.
export async function registerReturn(
  db: DB,
  organizationId: string,
  requestId: string,
  input: { returned: boolean; note?: string; now?: Date },
): Promise<RefundRequest> {
  const now = input.now ?? new Date();
  const request = await loadRequest(db, organizationId, requestId);
  if (request.productKind !== "fisico") throw new DomainError("Este pedido não é de produto físico.");
  const [updated] = await db
    .update(refundRequests)
    .set({
      returnStatus: input.returned ? "devolvido" : "nao_devolvido",
      returnNote: (input.note ?? "").trim().slice(0, 2000),
      updatedAt: now.toISOString(),
    })
    .where(eq(refundRequests.id, requestId))
    .returning();
  return updated;
}

export async function listRefundRequests(db: DB, organizationId: string, limit = 50): Promise<RefundRequest[]> {
  return db
    .select()
    .from(refundRequests)
    .where(eq(refundRequests.organizationId, organizationId))
    .orderBy(desc(refundRequests.createdAt))
    .limit(limit);
}

export async function listBuyerRefundRequests(db: DB, buyerEmail: string): Promise<RefundRequest[]> {
  return db
    .select()
    .from(refundRequests)
    .where(eq(refundRequests.buyerEmail, normalizeEmail(buyerEmail)))
    .orderBy(desc(refundRequests.createdAt))
    .limit(50);
}

export type BuyerPurchase = {
  organizationId: string;
  company: string;
  chargeId: string;
  product: string;
  paidCents: number;
  paidOn: string | null;
  productKind: string;
};

// Compras pagas do comprador logado, para pedir cancelamento sem código manual.
export async function listBuyerPurchases(db: DB, buyerEmail: string): Promise<BuyerPurchase[]> {
  const rows = await db
    .select({ org: organizations, sale: sales, charge: charges })
    .from(clients)
    .innerJoin(sales, and(eq(sales.organizationId, clients.organizationId), eq(sales.clientId, clients.id)))
    .innerJoin(charges, and(eq(charges.organizationId, sales.organizationId), eq(charges.saleId, sales.id)))
    .innerJoin(organizations, eq(organizations.id, clients.organizationId))
    .where(sql`lower(${clients.email}) = ${normalizeEmail(buyerEmail)} and ${charges.paidCents} > 0 and ${charges.status} <> 'cancelada'`)
    .orderBy(desc(charges.paidOn));
  const purchases: BuyerPurchase[] = [];
  for (const row of rows) {
    const items = await db
      .select()
      .from(saleItems)
      .where(and(eq(saleItems.organizationId, row.org.id), eq(saleItems.saleId, row.sale.id)));
    let productKind = "";
    for (const item of items) {
      if (!item.catalogItemId) continue;
      const [catalog] = await db.select().from(catalogItems).where(eq(catalogItems.id, item.catalogItemId));
      if (catalog?.format) {
        productKind = catalog.format;
        break;
      }
    }
    purchases.push({
      organizationId: row.org.id,
      company: row.org.tradeName,
      chargeId: row.charge.id,
      product: items.map((item) => item.description).join(", ") || row.sale.code,
      paidCents: row.charge.paidCents,
      paidOn: row.charge.paidOn,
      productKind: productKind || (items[0]?.kind === "servico" ? "servico" : "fisico"),
    });
  }
  return purchases;
}
