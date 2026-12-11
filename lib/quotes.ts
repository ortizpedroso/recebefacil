import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { assertCanSell } from "./billing";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { createSale, nextCodes } from "./ledger";
import { insertClient } from "./clients";
import { documentKind } from "./documents";
import { maskCpfOrCnpj, onlyDigits } from "./masks";
import { EMAIL_PATTERN } from "./reminder-email";
import { cents } from "./money";
import { acceptanceHash, acceptedName, canMove, chosenLines, defaultValidUntil, displayStatus, isPhone, MAX_ADJUSTMENT_CHARS, paymentPlan, paymentSentence, parseDecline, totalOf, validateQuote, type LineInput, type PaymentPlan, type QuoteInput, type QuoteLine, type DeclineReason, type QuoteStatus } from "./quote";
import { clients, organizations, quoteFollowups, quoteItems, quotes, sales } from "./schema";

type OrgRef = { id: string; viewerKey: string; timezone: string };

const nowIso = () => new Date().toISOString();

async function assertClient(db: DB, organizationId: string, clientId: string) {
  const [client] = await db.select({ id: clients.id }).from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.id, clientId)));
  if (!client) throw new DomainError("Cliente não encontrado.");
}

function itemRows(organizationId: string, quoteId: string, lines: readonly LineInput[]) {
  return lines.map((line, position) => ({
    id: randomUUID(),
    organizationId,
    quoteId,
    position,
    catalogItemId: line.catalogItemId,
    description: line.description,
    includes: line.includes,
    kind: line.kind,
    quantity: line.quantity,
    unitCents: line.unitCents,
    removable: line.removable,
    chosen: true,
  }));
}

export async function createQuote(db: DB, organizationId: string, raw: QuoteInput): Promise<string> {
  const input = validateQuote(raw);
  if (input.clientId) await assertClient(db, organizationId, input.clientId);
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [code] = await nextCodes(database, organizationId, "ORC", "quotes");
    const quoteId = randomUUID();
    const now = nowIso();
    await database.insert(quotes).values({
      id: quoteId,
      organizationId,
      code,
      clientId: input.clientId || null,
      contactLabel: input.contactLabel,
      contactPhone: input.contactPhone,
      status: "rascunho",
      quotedOn: input.quotedOn,
      validUntil: input.validUntil,
      serviceStart: input.serviceStart,
      serviceEnd: input.serviceEnd,
      paymentKind: input.paymentKind,
      notIncluded: input.notIncluded,
      notes: input.notes,
      totalCents: totalOf(input.lines),
      createdAt: now,
      updatedAt: now,
    });
    await database.insert(quoteItems).values(itemRows(organizationId, quoteId, input.lines));
    return quoteId;
  });
}

async function loadRow(db: DB, organizationId: string, quoteId: string) {
  const [row] = await db.select().from(quotes).where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId)));
  if (!row) throw new DomainError("Orçamento não encontrado.");
  return row;
}

// Rascunho muda à vontade. Depois de enviado, o que o cliente viu só muda quando ele pediu ajuste: aí salvar é publicar a versão nova, no mesmo link.
// Recusado também reabre: o cliente pode ter mudado de ideia, e salvar publica a versão nova, volta para enviado e apaga o motivo da recusa.
export async function updateQuote(db: DB, organizationId: string, quoteId: string, raw: QuoteInput, today: string = nowIso().slice(0, 10)) {
  const input = validateQuote(raw);
  if (input.clientId) await assertClient(db, organizationId, input.clientId);
  await db.transaction(async (tx) => {
    const database = tx as DB;
    const [row] = await database.select().from(quotes).where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId))).for("update");
    if (!row) throw new DomainError("Orçamento não encontrado.");
    const reopen = row.status === "recusado";
    const reissue = row.status === "enviado" || reopen;
    if (row.status !== "rascunho" && !reissue) throw new DomainError("Este orçamento já foi decidido e não pode mais ser editado. Duplique para fazer um novo.");
    if (reissue && input.validUntil < today) throw new DomainError("A validade já passou. Escolha uma data de hoje em diante para reenviar.");
    await database.delete(quoteItems).where(and(eq(quoteItems.organizationId, organizationId), eq(quoteItems.quoteId, quoteId)));
    await database.insert(quoteItems).values(itemRows(organizationId, quoteId, input.lines));
    await database
      .update(quotes)
      .set({
        clientId: input.clientId || null,
        contactLabel: input.contactLabel,
        contactPhone: input.contactPhone,
        quotedOn: input.quotedOn,
        validUntil: input.validUntil,
        serviceStart: input.serviceStart,
        serviceEnd: input.serviceEnd,
        paymentKind: input.paymentKind,
        notIncluded: input.notIncluded,
        notes: input.notes,
        totalCents: totalOf(input.lines),
        ...(reissue ? { revision: row.revision + 1, adjustmentNote: "", adjustmentAt: null, viewedAt: null, followupFrom: nowIso() } : {}),
        ...(reopen ? { status: "enviado" as const, decidedAt: null, declineReason: "", declineNote: "", followupPausedAt: null } : {}),
        updatedAt: nowIso(),
      })
      .where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId)));
  });
}

export type AdjustmentRequest = { organizationId: string; code: string };

// O cliente pede uma mudança em texto livre. Nada muda de preço sozinho: o profissional revisa e reenvia, e o link continua o mesmo.
export async function requestAdjustment(db: DB, quoteId: string, rawNote: string, now: Date = new Date()): Promise<AdjustmentRequest> {
  const note = rawNote.trim();
  if (!note) throw new DomainError("Conte o que você quer mudar.");
  if (note.length > MAX_ADJUSTMENT_CHARS) throw new DomainError(`O pedido aceita até ${MAX_ADJUSTMENT_CHARS} caracteres.`);
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [row] = await database.select().from(quotes).where(eq(quotes.id, quoteId)).for("update");
    if (!row) throw new DomainError("Orçamento não encontrado.");
    if (row.status !== "enviado") throw new DomainError("Este orçamento não aceita mais pedidos de ajuste.");
    await database.update(quotes).set({ adjustmentNote: note, adjustmentAt: now.toISOString(), updatedAt: now.toISOString() }).where(eq(quotes.id, quoteId));
    return { organizationId: row.organizationId, code: row.code };
  });
}

// Devolve true só quando o status mudou de fato. Quem avisa alguém depois da mudança depende disso para não repetir o aviso.
async function move(db: DB, organizationId: string, quoteId: string, to: QuoteStatus, patch: Partial<typeof quotes.$inferInsert> = {}): Promise<boolean> {
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [row] = await database.select().from(quotes).where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId))).for("update");
    if (!row) throw new DomainError("Orçamento não encontrado.");
    if (row.status === to) return false;
    if (!canMove(row.status, to)) throw new DomainError("Este orçamento não pode mais mudar para essa situação.");
    await database.update(quotes).set({ status: to, updatedAt: nowIso(), ...patch }).where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId)));
    return true;
  });
}

// Enviar exige plano ativo, como vender. Reenviar um já enviado não muda nada.
export async function sendQuote(db: DB, org: OrgRef, quoteId: string, now: Date = new Date()) {
  await assertCanSell(db, org, now);
  await move(db, org.id, quoteId, "enviado", { sentAt: now.toISOString(), followupFrom: now.toISOString() });
}

export const cancelQuote = (db: DB, organizationId: string, quoteId: string) => move(db, organizationId, quoteId, "cancelado", { decidedAt: nowIso() });

// Orçamento aprovado já virou venda e fica no histórico. Os demais podem ser apagados, e o link enviado passa a dar "não encontrado".
export async function deleteQuote(db: DB, organizationId: string, quoteId: string) {
  const row = await loadRow(db, organizationId, quoteId);
  if (row.status === "aprovado" || row.saleId) throw new DomainError("Este orçamento foi aprovado e virou venda. Cancele a venda se precisar desfazer.");
  await db.transaction(async (tx) => {
    const database = tx as DB;
    await database.delete(quoteFollowups).where(and(eq(quoteFollowups.organizationId, organizationId), eq(quoteFollowups.quoteId, quoteId)));
    await database.delete(quoteItems).where(and(eq(quoteItems.organizationId, organizationId), eq(quoteItems.quoteId, quoteId)));
    await database.delete(quotes).where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId)));
  });
}

// Recusa do cliente. O motivo é opcional: motivo desconhecido vira "não informado" e a nota é aparada.
export async function declineQuote(db: DB, quoteId: string, raw: { reason?: unknown; note?: unknown } = {}, now: Date = new Date()): Promise<boolean> {
  const [row] = await db.select({ organizationId: quotes.organizationId }).from(quotes).where(eq(quotes.id, quoteId));
  if (!row) throw new DomainError("Orçamento não encontrado.");
  const { reason, note } = parseDecline(raw);
  return move(db, row.organizationId, quoteId, "recusado", { decidedAt: now.toISOString(), declineReason: reason, declineNote: note });
}

// O profissional registra a perda (cliente sumiu ou recusou por fora). Só vale para orçamento enviado.
export async function markQuoteLost(db: DB, organizationId: string, quoteId: string, raw: { reason?: unknown; note?: unknown } = {}, now: Date = new Date()) {
  const row = await loadRow(db, organizationId, quoteId);
  if (row.status !== "enviado") throw new DomainError("Só um orçamento enviado pode ser marcado como perdido.");
  const { reason, note } = parseDecline(raw);
  await move(db, organizationId, quoteId, "recusado", { decidedAt: now.toISOString(), declineReason: reason, declineNote: note });
}

// Pausa ou retoma a retomada automática. Não muda o status do orçamento.
export async function setFollowupPaused(db: DB, organizationId: string, quoteId: string, paused: boolean, now: Date = new Date()) {
  await loadRow(db, organizationId, quoteId);
  await db.update(quotes).set({ followupPausedAt: paused ? now.toISOString() : null }).where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId)));
}

// Só a primeira abertura conta, e só de um orçamento enviado.
export async function markViewed(db: DB, quoteId: string, now: Date = new Date()) {
  await db.update(quotes).set({ viewedAt: now.toISOString() }).where(and(eq(quotes.id, quoteId), eq(quotes.status, "enviado"), sql`${quotes.viewedAt} is null`));
}

export async function duplicateQuote(db: DB, organizationId: string, quoteId: string, today: string): Promise<string> {
  const row = await loadRow(db, organizationId, quoteId);
  const items = await db.select().from(quoteItems).where(and(eq(quoteItems.organizationId, organizationId), eq(quoteItems.quoteId, quoteId))).orderBy(asc(quoteItems.position));
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [code] = await nextCodes(database, organizationId, "ORC", "quotes");
    const id = randomUUID();
    const now = nowIso();
    await database.insert(quotes).values({
      id,
      organizationId,
      code,
      clientId: row.clientId,
      contactLabel: row.contactLabel,
      contactPhone: row.contactPhone,
      status: "rascunho",
      quotedOn: today,
      validUntil: defaultValidUntil(today),
      serviceStart: row.serviceStart,
      serviceEnd: row.serviceEnd,
      paymentKind: row.paymentKind,
      notIncluded: row.notIncluded,
      notes: row.notes,
      totalCents: totalOf(items),
      createdAt: now,
      updatedAt: now,
    });
    await database.insert(quoteItems).values(itemRows(organizationId, id, items.map((item) => ({ ...item, catalogItemId: item.catalogItemId }))));
    return id;
  });
}

export const UNNAMED_CLIENT = "Cliente avulso";

export type QuoteListRow = { id: string; code: string; clientName: string; status: ReturnType<typeof displayStatus>; totalCents: number; quotedOn: string; validUntil: string; viewed: boolean; paid: boolean; declineReason: DeclineReason };
export type QuoteCounters = { sent: number; viewed: number; approved: number; paid: number };

export async function listQuotes(db: DB, organizationId: string, today: string): Promise<{ rows: QuoteListRow[]; counters: QuoteCounters }> {
  const found = await db
    .select({ quote: quotes, clientName: clients.name, saleStatus: sales.status })
    .from(quotes)
    .leftJoin(clients, eq(clients.id, quotes.clientId))
    .leftJoin(sales, eq(sales.id, quotes.saleId))
    .where(eq(quotes.organizationId, organizationId))
    .orderBy(desc(quotes.createdAt));
  const rows = found.map(({ quote, clientName, saleStatus }) => ({
    id: quote.id,
    code: quote.code,
    clientName: clientName ?? (quote.contactLabel || UNNAMED_CLIENT),
    status: displayStatus(quote.status, quote.validUntil, today, quote.adjustmentAt !== null),
    totalCents: quote.totalCents,
    quotedOn: quote.quotedOn,
    validUntil: quote.validUntil,
    viewed: quote.viewedAt !== null,
    paid: saleStatus === "parcial" || saleStatus === "paga",
    declineReason: quote.declineReason,
  }));
  const counters = {
    sent: found.filter(({ quote }) => quote.sentAt !== null).length,
    viewed: found.filter(({ quote }) => quote.viewedAt !== null).length,
    approved: found.filter(({ quote }) => quote.status === "aprovado").length,
    paid: rows.filter((row) => row.paid).length,
  };
  return { rows, counters };
}

export type QuoteView = {
  id: string;
  organizationId: string;
  code: string;
  clientId: string | null;
  clientName: string;
  contactPhone: string;
  contactEmail: string;
  companyName: string;
  status: QuoteStatus;
  display: ReturnType<typeof displayStatus>;
  revision: number;
  adjustmentNote: string;
  adjustmentAt: string | null;
  declineReason: DeclineReason;
  declineNote: string;
  followupFrom: string | null;
  followupPausedAt: string | null;
  quotedOn: string;
  validUntil: string;
  serviceStart: string;
  serviceEnd: string;
  paymentKind: QuoteInput["paymentKind"];
  notIncluded: string;
  notes: string;
  totalCents: number;
  acceptedName: string;
  decidedAt: string | null;
  saleId: string | null;
  lines: (QuoteLine & { chosen: boolean })[];
};

export async function loadQuote(db: DB, quoteId: string, today: string, organizationId?: string): Promise<QuoteView | null> {
  const [found] = await db
    .select({ quote: quotes, clientName: clients.name, clientEmail: clients.email, companyName: organizations.tradeName })
    .from(quotes)
    .leftJoin(clients, eq(clients.id, quotes.clientId))
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .where(organizationId ? and(eq(quotes.id, quoteId), eq(quotes.organizationId, organizationId)) : eq(quotes.id, quoteId));
  if (!found) return null;
  const { quote } = found;
  const items = await db.select().from(quoteItems).where(and(eq(quoteItems.organizationId, quote.organizationId), eq(quoteItems.quoteId, quote.id))).orderBy(asc(quoteItems.position));
  return {
    id: quote.id,
    organizationId: quote.organizationId,
    code: quote.code,
    clientId: quote.clientId,
    clientName: found.clientName ?? quote.contactLabel,
    contactPhone: quote.contactPhone,
    contactEmail: found.clientEmail ?? "",
    companyName: found.companyName,
    status: quote.status,
    display: displayStatus(quote.status, quote.validUntil, today, quote.adjustmentAt !== null),
    revision: quote.revision,
    adjustmentNote: quote.adjustmentNote,
    adjustmentAt: quote.adjustmentAt,
    declineReason: quote.declineReason,
    declineNote: quote.declineNote,
    followupFrom: quote.followupFrom,
    followupPausedAt: quote.followupPausedAt,
    quotedOn: quote.quotedOn,
    validUntil: quote.validUntil,
    serviceStart: quote.serviceStart,
    serviceEnd: quote.serviceEnd,
    paymentKind: quote.paymentKind,
    notIncluded: quote.notIncluded,
    notes: quote.notes,
    totalCents: quote.totalCents,
    acceptedName: quote.acceptedName,
    decidedAt: quote.decidedAt,
    saleId: quote.saleId,
    lines: items.map((item) => ({ id: item.id, description: item.description, includes: item.includes, kind: item.kind, quantity: item.quantity, unitCents: item.unitCents, removable: item.removable, chosen: item.chosen })),
  };
}

// Quem aprova um orçamento avulso diz como falar com ele. É daí que nasce o cadastro.
export type ApproveContact = { phone: string; email: string };
// Quem já é cliente com o mesmo e-mail e o mesmo WhatsApp não vira um segundo cadastro. Um dos dois sozinho não basta.
async function clientForContact(db: DB, organizationId: string, who: { name: string; phone: string; email: string }, quoteCode: string): Promise<string> {
  const digits = who.phone.replace(/\D/g, "");
  const [same] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(and(eq(clients.organizationId, organizationId), eq(clients.active, true), sql`lower(${clients.email}) = ${who.email.toLowerCase()}`, sql`regexp_replace(${clients.whatsapp}, '\D', '', 'g') = ${digits}`))
    .limit(1);
  if (same) return same.id;
  return insertClient(db, organizationId, { kind: "pf", name: who.name, document: "", email: who.email, phone: who.phone, whatsapp: who.phone, zip: "", state: "", city: "", district: "", street: "", number: "", complement: "", notes: `Cadastrado ao aprovar o orçamento ${quoteCode}.` });
}

export type ApproveInput = { chosenIds: string[]; name: string; revision?: number; contact?: ApproveContact; ip: string; agent: string; now?: Date; today: string };
export type ApproveResult = { saleId: string; plan: PaymentPlan; sentence: string; totalCents: number; already: boolean };

// O total é refeito aqui, a partir dos itens que o cliente deixou marcados. Nada que vem do navegador vale como preço.
// A trava na linha do orçamento faz o segundo clique, ou o duplo envio, receber a mesma venda.
export async function approveQuote(db: DB, quoteId: string, input: ApproveInput): Promise<ApproveResult> {
  const name = acceptedName(input.name);
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const database = tx as DB;
    const [row] = await database.select().from(quotes).where(eq(quotes.id, quoteId)).for("update");
    if (!row) throw new DomainError("Orçamento não encontrado.");
    const items = await database.select().from(quoteItems).where(and(eq(quoteItems.organizationId, row.organizationId), eq(quoteItems.quoteId, quoteId))).orderBy(asc(quoteItems.position));
    if (row.status === "aprovado" && row.saleId) {
      const plan = paymentPlan(row.paymentKind, row.totalCents, row.decidedAt?.slice(0, 10) ?? input.today, row.serviceStart, row.serviceEnd);
      return { saleId: row.saleId, plan, sentence: paymentSentence(plan), totalCents: row.totalCents, already: true };
    }
    if (row.status !== "enviado") throw new DomainError("Este orçamento não está mais disponível para aprovação.");
    if (row.adjustmentAt) throw new DomainError("Você pediu um ajuste. Assim que o profissional atualizar, este mesmo link mostra a versão nova.");
    if (input.revision !== undefined && input.revision !== row.revision) throw new DomainError("Este orçamento foi atualizado. Recarregue a página para ver a versão nova.");
    if (row.validUntil < input.today) throw new DomainError("Este orçamento venceu. Peça um novo ao profissional.");
    let clientId = row.clientId;
    if (!clientId) {
      const phone = (input.contact?.phone ?? "").trim();
      const email = (input.contact?.email ?? "").trim();
      if (!isPhone(phone)) throw new DomainError("Informe seu WhatsApp com DDD.");
      if (!EMAIL_PATTERN.test(email)) throw new DomainError("Informe um e-mail válido. É para lá que enviamos a confirmação.");
      clientId = await clientForContact(database, row.organizationId, { name, phone, email }, row.code);
    }
    const kept = chosenLines(items, input.chosenIds);
    const total = totalOf(kept);
    const plan = paymentPlan(row.paymentKind, total, input.today, row.serviceStart, row.serviceEnd);
    const keptIds = new Set(kept.map((item) => item.id));
    const dropped = items.filter((item) => !keptIds.has(item.id)).map((item) => item.id);
    if (dropped.length > 0) await database.update(quoteItems).set({ chosen: false }).where(and(eq(quoteItems.quoteId, quoteId), inArray(quoteItems.id, dropped)));
    const hash = acceptanceHash({
      code: row.code,
      quotedOn: row.quotedOn,
      validUntil: row.validUntil,
      serviceStart: row.serviceStart,
      serviceEnd: row.serviceEnd,
      payment: paymentSentence(plan),
      notIncluded: row.notIncluded,
      lines: kept,
      totalCents: total,
    });
    const saleId = await createSale(database, row.organizationId, {
      clientId,
      soldOn: input.today,
      discountCents: cents(0),
      notes: `Orçamento ${row.code}`,
      mode: plan.mode,
      entryCents: cents(plan.entryCents),
      installmentCount: 1,
      firstDue: plan.firstDue,
      periodicity: "mensal",
      method: "Pix",
      makeContract: false,
      items: kept.map((item) => ({ catalogItemId: null, description: item.description, kind: item.kind === "material" ? "produto" : "servico", quantity: item.quantity, unitCents: cents(item.unitCents) })),
    });
    await database
      .update(quotes)
      .set({ status: "aprovado", totalCents: total, decidedAt: now.toISOString(), clientId, acceptedName: name, acceptedIp: input.ip.slice(0, 80), acceptedAgent: input.agent.slice(0, 300), acceptedHash: hash, saleId, updatedAt: now.toISOString() })
      .where(eq(quotes.id, quoteId));
    return { saleId, plan, sentence: paymentSentence(plan), totalCents: total, already: false };
  });
}

export async function quoteOrganization(db: DB, quoteId: string): Promise<{ id: string; timezone: string }> {
  const [found] = await db.select({ id: organizations.id, timezone: organizations.timezone }).from(quotes).innerJoin(organizations, eq(organizations.id, quotes.organizationId)).where(eq(quotes.id, quoteId));
  if (!found) throw new DomainError("Orçamento não encontrado.");
  return found;
}

// CPF para a nota fiscal, informado depois de aprovar e sempre opcional. Só preenche o que está vazio: nunca troca o documento de um cadastro.
export async function saveQuoteDocument(db: DB, quoteId: string, rawDocument: string): Promise<"saved" | "kept"> {
  const digits = onlyDigits(rawDocument);
  const kind = documentKind(digits);
  if (!kind) throw new DomainError("CPF ou CNPJ inválido.");
  const [row] = await db.select({ status: quotes.status, clientId: quotes.clientId, organizationId: quotes.organizationId }).from(quotes).where(eq(quotes.id, quoteId));
  if (!row || row.status !== "aprovado" || !row.clientId) throw new DomainError("Orçamento não encontrado.");
  const updated = await db
    .update(clients)
    .set({ document: maskCpfOrCnpj(digits), kind })
    .where(and(eq(clients.id, row.clientId), eq(clients.organizationId, row.organizationId), eq(clients.document, "")))
    .returning({ id: clients.id });
  return updated.length > 0 ? "saved" : "kept";
}

export async function clientHasDocument(db: DB, quoteId: string): Promise<boolean> {
  const [found] = await db.select({ document: clients.document }).from(quotes).innerJoin(clients, eq(clients.id, quotes.clientId)).where(eq(quotes.id, quoteId));
  return Boolean(found?.document);
}
