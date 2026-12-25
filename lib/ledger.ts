import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { insertClient, type ClientInput } from "./clients";
import type { Periodicity } from "./dates";
import { addPeriod, periodIndexOnOrAfter } from "./dates";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { createPendingFiscalDocument } from "./fiscal";
import { claimIdempotency, fingerprintOf } from "./idempotency";
import { recordPaymentEntry, recordReversalEntries } from "./financial-ledger";
import { logError } from "./log";
import { enqueueOutbox } from "./outbox";
import { cents, type Cents } from "./money";
import { planSale, type ItemInput, type SaleInput, type SalePlan } from "./plan";
import { buildSchedule, scheduleTotal, type ScheduleRow } from "./schedule";
import { catalogItems, charges, clients, contracts, dueChanges, fiscalDocuments, payments, recurrences, reminderLog, saleItems, sales, stockMoves } from "./schema";
import { isOpen, settleStatus } from "./status";

export { DomainError };
export type { SaleInput };

function id() {
  return randomUUID();
}

function nowIso() {
  return new Date().toISOString();
}

const CODE_COLUMN = { sales: "code", charges: "code", contracts: "number", quotes: "code" } as const;

// Só funciona dentro de transação: o lock vale até o commit e serializa quem aloca código na mesma empresa.
export async function nextCodes(db: DB, organizationId: string, prefix: string, table: keyof typeof CODE_COLUMN, count = 1) {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`codigo:${organizationId}:${prefix}`}))`);
  const result = await db.execute(
    sql`select coalesce(max(substring(${sql.identifier(CODE_COLUMN[table])} from '^[A-Z]+-([0-9]+)$')::int), 0) as max from ${sql.identifier(table)} where organization_id = ${organizationId}`,
  );
  const max = Number((result.rows[0] as { max?: number | string } | undefined)?.max ?? 0);
  return Array.from({ length: count }, (_, index) => `${prefix}-${String(max + index + 1).padStart(4, "0")}`);
}

function saleStatus(total: number, paid: number, cancelled: boolean) {
  if (cancelled) return "cancelada";
  if (paid <= 0) return "aguardando";
  if (paid < total) return "parcial";
  return "paga";
}

const RECURRENCE_LABELS: Partial<Record<Periodicity, string>> = { mensal: "Mensalidade" };

function recurrenceLabel(periodicity: Periodicity) {
  return RECURRENCE_LABELS[periodicity] ?? "Cobrança recorrente";
}

async function validateClient(db: DB, organizationId: string, clientId: string) {
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.id, clientId)));
  if (!client) throw new DomainError("Cliente não encontrado.");
}

async function validateItems(db: DB, organizationId: string, items: ItemInput[]) {
  for (const item of items) {
    if (!item.catalogItemId) continue;
    const [catalog] = await db
      .select()
      .from(catalogItems)
      .where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, item.catalogItemId)));
    if (!catalog) throw new DomainError("Item do catálogo não encontrado.");
  }
}

type ChargeOrigin = { saleId: string | null; contractId: string | null; recurrenceId: string | null };

function chargeRow(organizationId: string, clientId: string, code: string, origin: ChargeOrigin, method: string, row: { dueOn: string; amountCents: number; number: number | null; count: number | null; label: string | null }) {
  return {
    id: id(),
    organizationId,
    code,
    clientId,
    ...origin,
    number: row.number,
    count: row.count,
    label: row.label,
    amountCents: row.amountCents,
    paidCents: 0,
    dueOn: row.dueOn,
    method,
    status: "pendente",
    paidOn: null,
  };
}

async function insertScheduleCharges(tx: DB, organizationId: string, clientId: string, origin: ChargeOrigin, method: string, rows: ScheduleRow[]) {
  const codes = await nextCodes(tx, organizationId, "COB", "charges", rows.length);
  await tx.insert(charges).values(rows.map((row, index) => chargeRow(organizationId, clientId, codes[index], origin, method, { ...row, count: rows.length })));
}

type StockItem = Pick<ItemInput, "catalogItemId" | "description" | "quantity">;

async function consumeStock(tx: DB, organizationId: string, saleId: string, item: StockItem) {
  if (!item.catalogItemId) return;
  const [updated] = await tx
    .update(catalogItems)
    .set({ stockQuantity: sql`${catalogItems.stockQuantity} - ${item.quantity}` })
    .where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, item.catalogItemId), isNotNull(catalogItems.stockQuantity), sql`${catalogItems.stockQuantity} >= ${item.quantity}`))
    .returning({ id: catalogItems.id });
  if (!updated) {
    const [catalog] = await tx.select().from(catalogItems).where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, item.catalogItemId)));
    if (catalog && catalog.stockQuantity !== null) throw new DomainError(`Estoque insuficiente para ${item.description}.`);
    return;
  }
  await tx.insert(stockMoves).values({ id: id(), organizationId, catalogItemId: updated.id, saleId, quantity: -item.quantity, reason: "venda", createdAt: nowIso() });
}

// Quanto de cada produto esta venda já tirou do estoque, lido dos movimentos. É o registro que torna a devolução idempotente.
async function stockTakenBy(tx: DB, organizationId: string, saleId: string) {
  const rows = await tx
    .select({ catalogItemId: stockMoves.catalogItemId, taken: sql<number>`coalesce(-sum(${stockMoves.quantity}), 0)::int` })
    .from(stockMoves)
    .where(and(eq(stockMoves.organizationId, organizationId), eq(stockMoves.saleId, saleId)))
    .groupBy(stockMoves.catalogItemId);
  return new Map(rows.map((row) => [row.catalogItemId, Number(row.taken)]));
}

async function restoreStock(tx: DB, organizationId: string, saleId: string, reason: string) {
  const [sale] = await tx.select({ source: sales.source }).from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
  const items = await tx.select().from(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, saleId)));
  // Venda do link só baixa na confirmação do pagamento: devolve apenas o que os movimentos provam que saiu.
  const taken = sale?.source === "link" ? await stockTakenBy(tx, organizationId, saleId) : null;
  for (const item of items) {
    if (!item.catalogItemId) continue;
    const quantity = taken ? Math.min(item.quantity, taken.get(item.catalogItemId) ?? 0) : item.quantity;
    if (quantity <= 0) continue;
    const [updated] = await tx
      .update(catalogItems)
      .set({ stockQuantity: sql`${catalogItems.stockQuantity} + ${quantity}` })
      .where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, item.catalogItemId), isNotNull(catalogItems.stockQuantity)))
      .returning({ id: catalogItems.id });
    if (updated) {
      await tx.insert(stockMoves).values({ id: id(), organizationId, catalogItemId: updated.id, saleId, quantity, reason, createdAt: nowIso() });
      if (taken) taken.set(item.catalogItemId, (taken.get(item.catalogItemId) ?? 0) - quantity);
    }
  }
}

// Baixa do estoque de uma venda do link, feita uma única vez no primeiro pagamento confirmado. Só roda dentro de savepoint (ver takeLinkStock).
async function consumeLinkStock(tx: DB, organizationId: string, saleId: string) {
  // Idempotência pelo saldo líquido: só baixa se ainda não está baixado. Editar devolve o estoque e o saldo volta a zero, então repagar baixa de novo.
  const moves = await tx.select({ quantity: stockMoves.quantity }).from(stockMoves).where(and(eq(stockMoves.organizationId, organizationId), eq(stockMoves.saleId, saleId)));
  const net = moves.reduce((sum, move) => sum + move.quantity, 0);
  if (net < 0) return;
  const items = await tx.select().from(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, saleId)));
  for (const item of items) await consumeStock(tx, organizationId, saleId, item);
}

// Corrida de estoque (outro comprador levou a última unidade) não pode desfazer um pagamento que já entrou: o erro fica registrado e só.
async function takeLinkStock(database: DB, organizationId: string, saleId: string) {
  const [sale] = await database.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
  // Baixa no PRIMEIRO pagamento confirmado (o comprador se comprometeu, mesmo parcelado); a idempotência é o saldo líquido em consumeLinkStock.
  if (!sale || sale.source !== "link") return;
  try {
    await database.transaction((savepoint) => consumeLinkStock(savepoint as DB, organizationId, saleId));
  } catch (error) {
    await logError(database, organizationId, "estoque.baixa", error);
  }
}

// A venda quitada ganha uma nota pendente. Falha ao criar a nota não pode desfazer o pagamento: o erro fica registrado e só.
async function createPendingFiscal(database: DB, organizationId: string, saleId: string) {
  const [sale] = await database.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
  if (!sale || sale.status !== "paga") return;
  try {
    await database.transaction((savepoint) => createPendingFiscalDocument(savepoint as DB, organizationId, saleId));
  } catch (error) {
    // Não registre o erro cru do Drizzle: a mensagem traz os parâmetros, incluindo o documento do cliente.
    await logError(database, organizationId, "fiscal.pendente", new Error("Falha ao criar a nota fiscal pendente."));
  }
}

// Estorno de uma venda do link: a venda cancela e o estoque baixado volta uma vez só. Venda de outra origem fica como está.
export async function cancelLinkSaleOnRefund(db: DB, organizationId: string, saleId: string) {
  const [sale] = await db.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
  if (!sale || sale.source !== "link" || sale.status === "cancelada") return;
  const rows = await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId)));
  // Ainda há dinheiro recebido por outro meio: a venda segue valendo.
  if (rows.some((row) => row.paidCents > 0)) return;
  await cancelSale(db, organizationId, saleId);
}

// A venda parcelada do link só vira à vista (Pix) enquanto nada a amarra: a cobrança indicada é a 1ª, nenhuma tem pagamento,
// nenhuma está cancelada e nenhuma tem vínculo com o Asaas. Com pagamento ou cobrança viva no Asaas, colapsar destruiria dinheiro ou vínculo.
function collapsibleLinkSale(sale: typeof sales.$inferSelect, rows: (typeof charges.$inferSelect)[], chargeId: string): boolean {
  if (sale.source !== "link" || sale.mode !== "parcelado" || sale.status === "cancelada") return false;
  if (rows.some((row) => row.paidCents > 0 || row.status === "cancelada" || row.asaasPaymentId !== null)) return false;
  return rows.find((row) => row.number === 1)?.id === chargeId;
}

// Total à vista que o Pix cobraria se a venda do link fosse colapsada agora, ou null quando ela não se encaixa. Só lê, não altera nada.
export async function linkSaleAvistaTotal(db: DB, organizationId: string, chargeId: string): Promise<number | null> {
  const [charge] = await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.id, chargeId)));
  if (!charge?.saleId) return null;
  const [sale] = await db.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, charge.saleId)));
  if (!sale) return null;
  const rows = await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, sale.id)));
  return collapsibleLinkSale(sale, rows, chargeId) ? await baseTotalOf(db, organizationId, sale) : null;
}

// Preço base da venda, sem o acréscimo de parcelamento: itens menos desconto. O Pix, sempre à vista, cobra só isso.
async function baseTotalOf(db: DB, organizationId: string, sale: typeof sales.$inferSelect): Promise<number> {
  const [row] = await db
    .select({ sum: sql<number>`coalesce(sum(${saleItems.totalCents}), 0)::int` })
    .from(saleItems)
    .where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, sale.id)));
  return Number(row?.sum ?? 0) - sale.discountCents;
}

// Pix é sempre à vista: a venda parcelada do link, ainda sem recebimento nem vínculo com o Asaas, vira de 1 parcela com o total na 1ª cobrança.
// As demais cobranças somem. Devolve false quando a venda não se encaixa (outra origem, já à vista, com pagamento, com Asaas ou cancelada).
export async function collapseLinkSaleToAvista(db: DB, organizationId: string, chargeId: string, methodLabel = "Pix"): Promise<boolean> {
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [charge] = await database.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.id, chargeId)));
    if (!charge?.saleId) return false;
    const { sale, rows } = await lockSaleCharges(database, organizationId, charge.saleId);
    if (!collapsibleLinkSale(sale, rows, chargeId)) return false;
    const first = rows.find((row) => row.number === 1);
    if (!first) return false;
    await deleteChargesOf(database, organizationId, rows.filter((row) => row.id !== first.id).map((row) => row.id));
    const baseCents = await baseTotalOf(database, organizationId, sale);
    await database.update(charges).set({ amountCents: baseCents, label: "À vista", count: 1, method: methodLabel }).where(eq(charges.id, first.id));
    await database.update(sales).set({ mode: "avista", installmentCount: 1, periodicity: null, totalCents: baseCents }).where(eq(sales.id, sale.id));
    return true;
  });
}

function contractTerms(mode: SaleInput["mode"], periodicity: Periodicity, count: number) {
  if (mode === "recorrente") return `Recorrência ${periodicity}`;
  return mode === "parcelado" ? `Entrada e ${count} parcelas` : "Pagamento à vista";
}

async function insertContract(
  tx: DB,
  organizationId: string,
  input: { clientId: string; saleId: string | null; description: string; totalCents: Cents; startsOn: string; endsOn: string | null; terms: string },
) {
  const contractId = id();
  const [number] = await nextCodes(tx, organizationId, "CTR", "contracts");
  await tx.insert(contracts).values({ id: contractId, organizationId, number, status: "ativo", ...input });
  return contractId;
}

async function writeSaleChildren(tx: DB, organizationId: string, saleId: string, input: SaleInput, plan: SalePlan) {
  for (const item of input.items) {
    await tx.insert(saleItems).values({
      id: id(),
      organizationId,
      saleId,
      catalogItemId: item.catalogItemId,
      description: item.description,
      kind: item.kind,
      quantity: item.quantity,
      unitCents: item.unitCents,
      totalCents: item.quantity * item.unitCents,
    });
    if (input.source !== "link") await consumeStock(tx, organizationId, saleId, item);
  }

  const contractId = input.makeContract
    ? await insertContract(tx, organizationId, {
        clientId: input.clientId,
        saleId,
        description: input.items.map((item) => item.description).join(", "),
        totalCents: plan.total,
        startsOn: input.soldOn,
        endsOn: input.mode === "parcelado" ? addPeriod(input.firstDue, input.periodicity, plan.count - 1) : null,
        terms: contractTerms(input.mode, input.periodicity, plan.count),
      })
    : null;

  const origin = { saleId, contractId, recurrenceId: null };
  if (input.mode === "recorrente") {
    const recurrenceId = id();
    await tx.insert(recurrences).values({
      id: recurrenceId,
      organizationId,
      clientId: input.clientId,
      catalogItemId: input.items[0]?.catalogItemId ?? null,
      description: input.items.map((item) => item.description).join(", "),
      amountCents: plan.total,
      periodicity: input.periodicity,
      startsOn: input.firstDue,
      nextOn: addPeriod(input.firstDue, input.periodicity, 1),
      endsOn: null,
      status: "ativa",
    });
    const [code] = await nextCodes(tx, organizationId, "COB", "charges");
    await tx.insert(charges).values(
      chargeRow(organizationId, input.clientId, code, { ...origin, recurrenceId }, input.method, {
        dueOn: input.firstDue,
        amountCents: plan.total,
        number: null,
        count: null,
        label: recurrenceLabel(input.periodicity),
      }),
    );
    return;
  }

  await insertScheduleCharges(tx, organizationId, input.clientId, origin, input.method, plan.rows);
  const [saved] = await tx
    .select({ sum: sql<number>`coalesce(sum(${charges.amountCents}), 0)::int` })
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId)));
  const expected = scheduleTotal(plan.rows);
  if (Number(saved?.sum ?? 0) !== expected) throw new DomainError("A soma das cobranças não fecha o total do cronograma.");
  if (plan.interestBp === 0 && plan.adjustBp === 0 && expected !== plan.total) throw new DomainError("A soma das parcelas não fecha o total.");
}

function salePlanColumns(plan: SalePlan) {
  return {
    installmentCount: plan.count,
    periodicity: plan.periodicity,
    interestMonthlyBp: plan.interestBp,
    adjustYearlyBp: plan.adjustBp,
    entryCents: plan.entry,
  };
}

export async function createSale(db: DB, organizationId: string, input: SaleInput, newClient?: ClientInput, idempotencyKey?: string): Promise<string> {
  const plan = planSale(input);
  if (input.paidNow && input.mode !== "avista") throw new DomainError("Só venda à vista pode nascer recebida.");
  if (!newClient) await validateClient(db, organizationId, input.clientId);
  await validateItems(db, organizationId, input.items);
  // Cliente novo, venda e recebimento entram juntos ou nenhum entra.
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const saleId = id();
    // Replay (clique duplo, F5, retry) devolve a venda já criada, sem duplicar cliente nem cobrança.
    const replay = await claimIdempotency(database, organizationId, "venda.criar", idempotencyKey, fingerprintOf({ input, newClient: newClient ?? null }), saleId);
    if (replay) return replay;
    const clientId = newClient ? await insertClient(database, organizationId, newClient) : input.clientId;
    const saleInput = { ...input, clientId };
    const [code] = await nextCodes(database, organizationId, "VND", "sales");
    await database.insert(sales).values({
      id: saleId,
      organizationId,
      code,
      clientId,
      soldOn: input.soldOn,
      discountCents: input.discountCents,
      totalCents: plan.total,
      notes: input.notes,
      mode: input.mode,
      status: "aguardando",
      source: input.source ?? "manual", offerId: input.offerId ?? "", couponCode: input.couponCode ?? "", utm: input.utm ?? "{}",
      affiliateLinkId: input.affiliateLinkId ?? "", affiliateOrganizationId: input.affiliateOrganizationId ?? "", affiliateCommissionBp: input.affiliateCommissionBp ?? 0,
      ...salePlanColumns(plan),
      createdAt: nowIso(),
    });
    await writeSaleChildren(database, organizationId, saleId, saleInput, plan);
    if (input.paidNow) {
      const [charge] = await database.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId)));
      await applyPayment(database, organizationId, {
        chargeId: charge.id,
        amountCents: plan.total,
        feeCents: cents(0),
        paidOn: input.paidNow.paidOn,
        method: input.paidNow.method,
        note: "",
        idempotencyKey: `venda:${saleId}`,
      });
    }
    return saleId;
  });
}

async function lockSaleCharges(tx: DB, organizationId: string, saleId: string) {
  const [sale] = await tx
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)))
    .for("update");
  if (!sale) throw new DomainError("Venda não encontrada.");
  const rows = await tx
    .select()
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId)))
    .for("update");
  return { sale, rows };
}

async function deleteChargesOf(tx: DB, organizationId: string, chargeIds: string[]) {
  if (chargeIds.length === 0) return;
  await tx.delete(dueChanges).where(and(eq(dueChanges.organizationId, organizationId), inArray(dueChanges.chargeId, chargeIds)));
  await tx.delete(payments).where(and(eq(payments.organizationId, organizationId), inArray(payments.chargeId, chargeIds)));
  await tx.delete(reminderLog).where(and(eq(reminderLog.organizationId, organizationId), inArray(reminderLog.chargeId, chargeIds)));
  await tx.delete(charges).where(and(eq(charges.organizationId, organizationId), inArray(charges.id, chargeIds)));
}

async function deleteRecurrencesOf(tx: DB, organizationId: string, chargeRows: { recurrenceId: string | null }[]) {
  const recurrenceIds = [...new Set(chargeRows.map((charge) => charge.recurrenceId).filter((value): value is string => Boolean(value)))];
  if (recurrenceIds.length === 0) return;
  await tx.delete(recurrences).where(and(eq(recurrences.organizationId, organizationId), inArray(recurrences.id, recurrenceIds)));
}

export async function updateSale(db: DB, organizationId: string, saleId: string, input: SaleInput) {
  const plan = planSale(input);
  await validateClient(db, organizationId, input.clientId);
  await validateItems(db, organizationId, input.items);
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const { sale, rows } = await lockSaleCharges(database, organizationId, saleId);
    if (sale.status === "cancelada") throw new DomainError("Venda cancelada não pode ser editada.");
    if (rows.some((charge) => charge.paidCents > 0)) throw new DomainError("Desfaça os recebimentos antes de editar a venda.");
    await restoreStock(database, organizationId, saleId, "edicao");
    await database.delete(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, saleId)));
    await deleteChargesOf(database, organizationId, rows.map((charge) => charge.id));
    await database.delete(contracts).where(and(eq(contracts.organizationId, organizationId), eq(contracts.saleId, saleId)));
    await deleteRecurrencesOf(database, organizationId, rows);
    await database
      .update(sales)
      .set({
        clientId: input.clientId,
        soldOn: input.soldOn,
        discountCents: input.discountCents,
        totalCents: plan.total,
        notes: input.notes,
        mode: input.mode,
        status: "aguardando",
        ...salePlanColumns(plan),
      })
      .where(eq(sales.id, saleId));
    await writeSaleChildren(database, organizationId, saleId, { ...input, source: sale.source as SaleInput["source"] }, plan);
    return saleId;
  });
}

export type ContractInput = {
  clientId: string;
  description: string;
  totalCents: Cents;
  startsOn: string;
  endsOn: string | null;
  terms: string;
  installmentCount: number;
  firstDue: string;
  periodicity: Periodicity;
  method: string;
};

const MAX_CONTRACT_INSTALLMENTS = 60;

export async function createContract(db: DB, organizationId: string, input: ContractInput) {
  if (!Number.isInteger(input.installmentCount) || input.installmentCount < 1 || input.installmentCount > MAX_CONTRACT_INSTALLMENTS) {
    throw new DomainError(`A quantidade de parcelas deve ficar entre 1 e ${MAX_CONTRACT_INSTALLMENTS}.`);
  }
  if (input.totalCents < input.installmentCount) throw new DomainError("O valor não cobre um centavo por parcela.");
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.id, input.clientId)));
  if (!client) throw new DomainError("Cliente não encontrado.");
  const rows = buildSchedule({
    financedCents: input.totalCents,
    entryCents: cents(0),
    count: input.installmentCount,
    firstDue: input.firstDue,
    soldOn: input.startsOn,
    periodicity: input.periodicity,
    interestMonthlyBp: 0,
    adjustYearlyBp: 0,
  });
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const contractId = id();
    const [number] = await nextCodes(database, organizationId, "CTR", "contracts");
    await database.insert(contracts).values({
      id: contractId,
      organizationId,
      number,
      clientId: input.clientId,
      saleId: null,
      description: input.description,
      totalCents: input.totalCents,
      startsOn: input.startsOn,
      endsOn: input.endsOn,
      status: "ativo",
      terms: input.terms,
    });
    await insertScheduleCharges(database, organizationId, input.clientId, { saleId: null, contractId, recurrenceId: null }, input.method, rows);
    return contractId;
  });
}

export type RecurrenceInput = {
  clientId: string;
  description: string;
  amountCents: Cents;
  periodicity: Periodicity;
  startsOn: string;
  endsOn: string | null;
  method: string;
};

export async function createRecurrence(db: DB, organizationId: string, input: RecurrenceInput) {
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.id, input.clientId)));
  if (!client) throw new DomainError("Cliente não encontrado.");
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const recurrenceId = id();
    await database.insert(recurrences).values({
      id: recurrenceId,
      organizationId,
      clientId: input.clientId,
      catalogItemId: null,
      description: input.description,
      amountCents: input.amountCents,
      periodicity: input.periodicity,
      startsOn: input.startsOn,
      nextOn: addPeriod(input.startsOn, input.periodicity, 1),
      endsOn: input.endsOn,
      status: "ativa",
    });
    const [code] = await nextCodes(database, organizationId, "COB", "charges");
    await database.insert(charges).values(
      chargeRow(organizationId, input.clientId, code, { saleId: null, contractId: null, recurrenceId }, input.method, {
        dueOn: input.startsOn,
        amountCents: input.amountCents,
        number: null,
        count: null,
        label: recurrenceLabel(input.periodicity),
      }),
    );
    return recurrenceId;
  });
}

export type ChargeInput = {
  clientId: string;
  amountCents: Cents;
  dueOn: string;
  method: string;
  idempotencyKey?: string;
};

export async function createCharge(db: DB, organizationId: string, input: ChargeInput) {
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.id, input.clientId)));
  if (!client) throw new DomainError("Cliente não encontrado.");
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const chargeId = id();
    const { idempotencyKey, ...content } = input;
    const replay = await claimIdempotency(database, organizationId, "cobranca.criar", idempotencyKey, fingerprintOf(content), chargeId);
    if (replay) return replay;
    const [code] = await nextCodes(database, organizationId, "COB", "charges");
    const row = chargeRow(organizationId, input.clientId, code, { saleId: null, contractId: null, recurrenceId: null }, input.method, {
      dueOn: input.dueOn,
      amountCents: input.amountCents,
      number: null,
      count: null,
      label: null,
    });
    await database.insert(charges).values({ ...row, id: chargeId });
    return chargeId;
  });
}

export async function updateContract(
  db: DB,
  organizationId: string,
  contractId: string,
  input: { description: string; startsOn: string; endsOn: string | null; terms: string },
) {
  const [contract] = await db.select().from(contracts).where(and(eq(contracts.organizationId, organizationId), eq(contracts.id, contractId)));
  if (!contract) throw new DomainError("Contrato não encontrado.");
  await db
    .update(contracts)
    .set({ description: input.description, startsOn: input.startsOn, endsOn: input.endsOn, terms: input.terms })
    .where(eq(contracts.id, contractId));
}

export async function updateRecurrence(
  db: DB,
  organizationId: string,
  recurrenceId: string,
  input: { description: string; amountCents: Cents; endsOn: string | null },
) {
  if (input.amountCents <= 0) throw new DomainError("O valor precisa ser maior que zero.");
  const [recurrence] = await db.select().from(recurrences).where(and(eq(recurrences.organizationId, organizationId), eq(recurrences.id, recurrenceId)));
  if (!recurrence) throw new DomainError("Recorrência não encontrada.");
  await db
    .update(recurrences)
    .set({ description: input.description, amountCents: input.amountCents, endsOn: input.endsOn })
    .where(eq(recurrences.id, recurrenceId));
}

async function refreshSale(tx: DB, organizationId: string, saleId: string) {
  const [sale] = await tx.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
  if (!sale || sale.status === "cancelada") return;
  const rows = await tx
    .select()
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId), ne(charges.status, "cancelada")));
  const paid = rows.reduce((sum, row) => sum + row.paidCents, 0);
  // Venda recorrente ganha cobranças a cada ciclo, então o esperado é um ciclo. As demais esperam o cronograma inteiro.
  const expected = sale.mode === "recorrente" ? sale.totalCents : rows.reduce((sum, row) => sum + row.amountCents, 0);
  await tx.update(sales).set({ status: saleStatus(expected, paid, false) }).where(eq(sales.id, saleId));
}

type PaymentInput = { chargeId: string; amountCents: Cents; feeCents?: Cents; paidOn: string; method: string; note: string; idempotencyKey?: string };

export async function registerPayment(db: DB, organizationId: string, input: PaymentInput) {
  return db.transaction((tx) => applyPayment(tx as DB, organizationId, input));
}

async function applyPayment(database: DB, organizationId: string, input: PaymentInput) {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new DomainError("O valor precisa ser maior que zero.");
  const feeCents = input.feeCents ?? 0;
  if (!Number.isInteger(feeCents) || feeCents < 0) throw new DomainError("Multa e juros não podem ser negativos.");
  const [charge] = await database
    .select()
    .from(charges)
    .where(and(eq(charges.organizationId, organizationId), eq(charges.id, input.chargeId)));
  if (!charge) throw new DomainError("Cobrança não encontrada.");
  const [inserted] = await database
    .insert(payments)
    .values({
      id: id(),
      organizationId,
      chargeId: charge.id,
      amountCents: input.amountCents,
      feeCents,
      paidOn: input.paidOn,
      method: input.method,
      note: input.note,
      idempotencyKey: input.idempotencyKey ?? null,
      reversedAt: null,
    })
    .onConflictDoNothing({ target: [payments.organizationId, payments.idempotencyKey] })
    .returning({ id: payments.id });
  if (!inserted) {
    const [existing] = await database
      .select()
      .from(payments)
      .where(and(eq(payments.organizationId, organizationId), eq(payments.idempotencyKey, input.idempotencyKey ?? "")));
    if (!existing || existing.chargeId !== charge.id || existing.amountCents !== input.amountCents) {
      throw new DomainError("A mesma chave veio com outro valor.");
    }
    return existing.id;
  }
  // Uma instrução só decide saldo e bloqueio, então dois pagamentos simultâneos nunca passam do valor.
  const [updated] = await database
    .update(charges)
    .set({ paidCents: sql`${charges.paidCents} + ${input.amountCents}`, paidOn: input.paidOn })
    .where(
      and(
        eq(charges.organizationId, organizationId),
        eq(charges.id, charge.id),
        ne(charges.status, "cancelada"),
        sql`${charges.paidCents} + ${input.amountCents} <= ${charges.amountCents}`,
      ),
    )
    .returning();
  if (!updated) {
    const [fresh] = await database.select().from(charges).where(eq(charges.id, charge.id));
    throw new DomainError(fresh?.status === "cancelada" ? "Esta cobrança não aceita pagamento." : "O pagamento passa do saldo.");
  }
  await database.update(charges).set({ status: settleStatus(updated) }).where(eq(charges.id, updated.id));
  await recordPaymentEntry(database, organizationId, {
    chargeId: charge.id,
    paymentId: inserted.id,
    amountCents: input.amountCents,
    lateFeeCents: feeCents,
    paidOn: input.paidOn,
    method: input.method,
    installments: charge.count,
    idempotencyKey: input.idempotencyKey ?? null,
  });
  // O aviso do recebimento nasce na mesma transação do dinheiro (outbox): se ela
  // confirma, o evento existe e será processado com retry; webhook duplicado não
  // duplica porque o pagamento duplicado nem chega aqui e a chave é o pagamento.
  await enqueueOutbox(database, {
    organizationId,
    topic: "pagamento.recebido",
    dedupeKey: inserted.id,
    payload: {
      chargeId: charge.id,
      paymentId: inserted.id,
      amountCents: input.amountCents,
      feeCents,
      method: input.method,
      paidOn: input.paidOn,
    },
  });
  if (updated.saleId) {
    await refreshSale(database, organizationId, updated.saleId);
    await takeLinkStock(database, organizationId, updated.saleId);
    await createPendingFiscal(database, organizationId, updated.saleId);
  }
  return inserted.id;
}

// Sem paymentIds desfaz todos os recebimentos da cobrança. Com eles, só os indicados (um estorno do Asaas não deve levar junto o dinheiro recebido por outro meio).
export async function reverseCharge(db: DB, organizationId: string, chargeId: string, paymentIds?: string[]) {
  if (paymentIds?.length === 0) return;
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [charge] = await database
      .select()
      .from(charges)
      .where(and(eq(charges.organizationId, organizationId), eq(charges.id, chargeId)))
      .for("update");
    if (!charge) throw new DomainError("Cobrança não encontrada.");
    const reversing = await database
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.organizationId, organizationId), eq(payments.chargeId, chargeId), isNull(payments.reversedAt), paymentIds ? inArray(payments.id, paymentIds) : undefined));
    await database
      .update(payments)
      .set({ reversedAt: nowIso() })
      .where(and(eq(payments.organizationId, organizationId), eq(payments.chargeId, chargeId), isNull(payments.reversedAt), paymentIds ? inArray(payments.id, paymentIds) : undefined));
    const [standing] = await database
      .select({ paid: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int`, lastPaidOn: sql<string | null>`max(${payments.paidOn})` })
      .from(payments)
      .where(and(eq(payments.organizationId, organizationId), eq(payments.chargeId, chargeId), isNull(payments.reversedAt)));
    const paidCents = Number(standing?.paid ?? 0);
    await database
      .update(charges)
      .set({ paidCents, paidOn: standing?.lastPaidOn ?? null, status: settleStatus({ ...charge, paidCents }) })
      .where(eq(charges.id, chargeId));
    await recordReversalEntries(database, organizationId, reversing.map((row) => row.id), nowIso().slice(0, 10));
    if (charge.saleId) await refreshSale(database, organizationId, charge.saleId);
  });
}

export async function changeDueDate(db: DB, organizationId: string, chargeId: string, dueOn: string) {
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [charge] = await database
      .select()
      .from(charges)
      .where(and(eq(charges.organizationId, organizationId), eq(charges.id, chargeId)))
      .for("update");
    if (!charge) throw new DomainError("Cobrança não encontrada.");
    if (!isOpen(charge)) throw new DomainError("Esta cobrança não muda de vencimento.");
    await database.insert(dueChanges).values({
      id: id(),
      organizationId,
      chargeId,
      previousDue: charge.dueOn,
      nextDue: dueOn,
      createdAt: nowIso(),
    });
    await database.update(charges).set({ dueOn }).where(eq(charges.id, chargeId));
  });
}

export async function setRecurrenceStatus(db: DB, organizationId: string, recurrenceId: string, status: "ativa" | "suspensa" | "cancelada") {
  await db.update(recurrences).set({ status }).where(and(eq(recurrences.organizationId, organizationId), eq(recurrences.id, recurrenceId)));
}

export async function setContractStatus(db: DB, organizationId: string, contractId: string, status: "ativo" | "suspenso" | "encerrado") {
  const [contract] = await db.select().from(contracts).where(and(eq(contracts.organizationId, organizationId), eq(contracts.id, contractId)));
  if (!contract) throw new DomainError("Contrato não encontrado.");
  await db.update(contracts).set({ status }).where(eq(contracts.id, contractId));
}

export async function cancelSale(db: DB, organizationId: string, saleId: string) {
  await db.transaction(async (tx) => {
    const database = tx as DB;
    const { sale, rows } = await lockSaleCharges(database, organizationId, saleId);
    if (sale.status === "cancelada") return;
    if (rows.some((row) => row.paidCents > 0)) throw new DomainError("Desfaça os recebimentos antes de cancelar a venda.");
    await restoreStock(database, organizationId, saleId, "cancelamento");
    await database.update(sales).set({ status: "cancelada" }).where(eq(sales.id, saleId));
    await database.update(charges).set({ status: "cancelada" }).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId)));
    await database.update(fiscalDocuments).set({ status: "cancelada" }).where(and(eq(fiscalDocuments.organizationId, organizationId), eq(fiscalDocuments.saleId, saleId), eq(fiscalDocuments.status, "pendente")));
    await database.update(contracts).set({ status: "encerrado" }).where(and(eq(contracts.organizationId, organizationId), eq(contracts.saleId, saleId)));
    const recurrenceIds = [...new Set(rows.map((row) => row.recurrenceId).filter((value): value is string => Boolean(value)))];
    if (recurrenceIds.length > 0) {
      await database.update(recurrences).set({ status: "cancelada" }).where(and(eq(recurrences.organizationId, organizationId), inArray(recurrences.id, recurrenceIds)));
    }
  });
}

export async function createContractForSale(db: DB, organizationId: string, saleId: string) {
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const { sale, rows } = await lockSaleCharges(database, organizationId, saleId);
    if (sale.status === "cancelada") throw new DomainError("Venda cancelada não tem contrato.");
    const [existing] = await database.select().from(contracts).where(and(eq(contracts.organizationId, organizationId), eq(contracts.saleId, saleId)));
    if (existing) return existing.id;
    const items = await database.select().from(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, saleId)));
    const lastDue = rows.filter((row) => row.status !== "cancelada").map((row) => row.dueOn).sort().at(-1) ?? null;
    return insertContract(database, organizationId, {
      clientId: sale.clientId,
      saleId,
      description: items.map((item) => item.description).join(", "),
      totalCents: cents(sale.totalCents),
      startsOn: sale.soldOn,
      endsOn: sale.mode === "parcelado" ? lastDue : null,
      terms: contractTerms(sale.mode as SaleInput["mode"], (sale.periodicity ?? "mensal") as Periodicity, sale.installmentCount ?? 1),
    });
  });
}

// Para de gerar cobranças novas e cancela as que ainda nem venceram e não têm pagamento. O que já foi cobrado continua valendo.
export async function endSubscription(db: DB, organizationId: string, saleId: string, today: string) {
  await db.transaction(async (tx) => {
    const database = tx as DB;
    const { sale, rows } = await lockSaleCharges(database, organizationId, saleId);
    if (sale.mode !== "recorrente") throw new DomainError("Só mensalidade pode ser encerrada.");
    if (sale.status === "cancelada") throw new DomainError("Venda cancelada.");
    const recurrenceIds = [...new Set(rows.map((row) => row.recurrenceId).filter((value): value is string => Boolean(value)))];
    if (recurrenceIds.length > 0) {
      await database.update(recurrences).set({ status: "cancelada" }).where(and(eq(recurrences.organizationId, organizationId), inArray(recurrences.id, recurrenceIds)));
    }
    const future = rows.filter((row) => isOpen(row) && row.paidCents === 0 && row.dueOn > today).map((row) => row.id);
    if (future.length > 0) {
      await database.update(charges).set({ status: "cancelada" }).where(and(eq(charges.organizationId, organizationId), inArray(charges.id, future)));
    }
    await refreshSale(database, organizationId, saleId);
  });
}

export async function deleteSale(db: DB, organizationId: string, saleId: string) {
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const { sale, rows } = await lockSaleCharges(database, organizationId, saleId);
    if (sale.status === "cancelada") throw new DomainError("Venda cancelada não pode ser excluída.");
    if (rows.some((charge) => charge.paidCents > 0)) throw new DomainError("Desfaça os recebimentos antes de excluir a venda.");
    await restoreStock(database, organizationId, saleId, "exclusao");
    await deleteChargesOf(database, organizationId, rows.map((charge) => charge.id));
    await database.delete(stockMoves).where(and(eq(stockMoves.organizationId, organizationId), eq(stockMoves.saleId, saleId)));
    await database.delete(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, saleId)));
    await database.delete(contracts).where(and(eq(contracts.organizationId, organizationId), eq(contracts.saleId, saleId)));
    await database.delete(fiscalDocuments).where(and(eq(fiscalDocuments.organizationId, organizationId), eq(fiscalDocuments.saleId, saleId)));
    await deleteRecurrencesOf(database, organizationId, rows);
    await database.delete(sales).where(eq(sales.id, saleId));
  });
}

const MAX_CYCLES_PER_PASS = 24;

export async function advanceRecurrences(db: DB, organizationId: string, today: string) {
  const active = await db.select().from(recurrences).where(and(eq(recurrences.organizationId, organizationId), eq(recurrences.status, "ativa")));
  for (const recurrence of active) {
    const periodicity = recurrence.periodicity as Periodicity;
    // Cada vencimento parte do dia original. Encadear de mês em mês deixaria 31 de janeiro virar dia 28 para sempre.
    let index = periodIndexOnOrAfter(recurrence.startsOn, periodicity, recurrence.nextOn);
    let next = addPeriod(recurrence.startsOn, periodicity, index);
    const due: string[] = [];
    while (next <= today && due.length < MAX_CYCLES_PER_PASS) {
      if (recurrence.endsOn && next > recurrence.endsOn) break;
      due.push(next);
      index += 1;
      next = addPeriod(recurrence.startsOn, periodicity, index);
    }
    if (due.length === 0 && next === recurrence.nextOn) continue;
    await db.transaction(async (tx) => {
      const database = tx as DB;
      if (due.length > 0) {
        const [sample] = await database
          .select()
          .from(charges)
          .where(and(eq(charges.organizationId, organizationId), eq(charges.recurrenceId, recurrence.id)))
          .limit(1);
        const codes = await nextCodes(database, organizationId, "COB", "charges", due.length);
        for (const [position, dueOn] of due.entries()) {
          await database
            .insert(charges)
            .values(
              chargeRow(
                organizationId,
                recurrence.clientId,
                codes[position],
                { saleId: sample?.saleId ?? null, contractId: sample?.contractId ?? null, recurrenceId: recurrence.id },
                sample?.method ?? "Pix",
                { dueOn, amountCents: recurrence.amountCents, number: null, count: null, label: recurrenceLabel(periodicity) },
              ),
            )
            .onConflictDoNothing({ target: [charges.recurrenceId, charges.dueOn], where: sql`recurrence_id is not null` });
        }
      }
      await database.update(recurrences).set({ nextOn: next }).where(eq(recurrences.id, recurrence.id));
    });
  }
}
