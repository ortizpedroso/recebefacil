import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, lte } from "drizzle-orm";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { enqueueOutbox } from "./outbox";
import {
  whatsappCreditEntries, whatsappCreditLots, whatsappCreditOrders, whatsappMessages, whatsappSettings,
  type WhatsAppCreditKind,
} from "./schema";

// Créditos pré-pagos separados por tipo. Sem saldo, não envia; nunca debita do
// saldo de vendas. Reserva só vira consumo quando a Meta confirma a entrega.
export const WHATSAPP_CREDIT_PACKAGES = [
  { code: "marketing-100", kind: "marketing", quantity: 100, amountCents: 4900, label: "100 mensagens de marketing" },
  { code: "marketing-500", kind: "marketing", quantity: 500, amountCents: 22900, label: "500 mensagens de marketing" },
  { code: "marketing-1000", kind: "marketing", quantity: 1000, amountCents: 42900, label: "1.000 mensagens de marketing" },
  { code: "utilidade-100", kind: "utilidade", quantity: 100, amountCents: 900, label: "100 mensagens de utilidade" },
  { code: "utilidade-500", kind: "utilidade", quantity: 500, amountCents: 4500, label: "500 mensagens de utilidade" },
  { code: "atendimento-100", kind: "atendimento", quantity: 100, amountCents: 900, label: "100 mensagens de atendimento" },
  { code: "atendimento-500", kind: "atendimento", quantity: 500, amountCents: 4500, label: "500 mensagens de atendimento" },
] as const;
export const AUTOMATION_PLAN = { code: "automacao", amountCents: 4990, marketing: 50, atendimento: 200 } as const;
export const CREDIT_KINDS: WhatsAppCreditKind[] = ["marketing", "utilidade", "atendimento"];

type Lot = typeof whatsappCreditLots.$inferSelect;
type Entry = typeof whatsappCreditEntries.$inferSelect;

export function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

async function lotState(db: DB, lot: Lot) {
  const entries = await db.select().from(whatsappCreditEntries).where(eq(whatsappCreditEntries.lotId, lot.id));
  const sum = (kind: Entry["entryKind"]) => entries.filter((e) => e.entryKind === kind).reduce((n, e) => n + e.quantity, 0);
  const consumed = sum("consumo");
  const expired = sum("expiracao");
  const reserved = Math.max(0, sum("reserva") - sum("liberacao") - consumed);
  const available = Math.max(0, lot.quantity - consumed - expired - reserved);
  return { lot, consumed, expired, reserved, available };
}

export async function creditBalances(db: DB, organizationId: string, now = new Date()) {
  const lots = await db.select().from(whatsappCreditLots)
    .where(eq(whatsappCreditLots.organizationId, organizationId))
    .orderBy(asc(whatsappCreditLots.expiresAt));
  const result = Object.fromEntries(CREDIT_KINDS.map((kind) => [kind, { available: 0, reserved: 0, consumed: 0, expiringSoon: 0, nextExpiry: "" }])) as Record<WhatsAppCreditKind, { available: number; reserved: number; consumed: number; expiringSoon: number; nextExpiry: string }>;
  for (const lot of lots) {
    const state = await lotState(db, lot);
    const bucket = result[lot.kind];
    bucket.reserved += state.reserved;
    bucket.consumed += state.consumed;
    if (new Date(lot.expiresAt) > now) {
      bucket.available += state.available;
      if (state.available > 0 && new Date(lot.expiresAt).getTime() - now.getTime() <= 30 * 86400_000) bucket.expiringSoon += state.available;
      if (state.available > 0 && !bucket.nextExpiry) bucket.nextExpiry = lot.expiresAt;
    }
  }
  return result;
}

export async function grantCredits(db: DB, input: {
  organizationId: string; kind: WhatsAppCreditKind; quantity: number; source: string;
  sourceKey: string; expiresAt: Date; now?: Date;
}): Promise<string> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new DomainError("Quantidade de créditos inválida.");
  const now = input.now ?? new Date();
  const [existing] = await db.select().from(whatsappCreditLots)
    .where(and(eq(whatsappCreditLots.organizationId, input.organizationId), eq(whatsappCreditLots.sourceKey, input.sourceKey)));
  if (existing) return existing.id;
  const id = randomUUID();
  const [inserted] = await db.insert(whatsappCreditLots).values({
    id, organizationId: input.organizationId, kind: input.kind, source: input.source,
    quantity: input.quantity, expiresAt: input.expiresAt.toISOString(), sourceKey: input.sourceKey, createdAt: now.toISOString(),
  }).onConflictDoNothing().returning({ id: whatsappCreditLots.id });
  if (!inserted) {
    const [row] = await db.select().from(whatsappCreditLots)
      .where(and(eq(whatsappCreditLots.organizationId, input.organizationId), eq(whatsappCreditLots.sourceKey, input.sourceKey)));
    return row.id;
  }
  await db.insert(whatsappCreditEntries).values({
    id: randomUUID(), organizationId: input.organizationId, lotId: id, kind: input.kind, entryKind: "credito",
    quantity: input.quantity, messageId: "", reason: input.source, sourceKey: `credito:${input.sourceKey}`, createdAt: now.toISOString(),
  }).onConflictDoNothing();
  return id;
}

// Compra nasce pendente: nenhum débito e nenhum crédito até a confirmação de
// pagamento chamar confirmCreditOrder (cobrança da plataforma, platform-billing).
export async function createCreditOrder(db: DB, organizationId: string, packageCode: string, now = new Date()) {
  const pack = WHATSAPP_CREDIT_PACKAGES.find((item) => item.code === packageCode);
  if (!pack) throw new DomainError("Pacote de créditos desconhecido.");
  const id = randomUUID();
  await db.insert(whatsappCreditOrders).values({
    id, organizationId, packageCode: pack.code, kind: pack.kind, quantity: pack.quantity,
    amountCents: pack.amountCents, status: "pendente", paymentRef: "", createdAt: now.toISOString(), paidAt: null,
  });
  return { id, ...pack };
}

export async function confirmCreditOrder(db: DB, orderId: string, paymentRef: string, now = new Date()) {
  const [order] = await db.select().from(whatsappCreditOrders).where(eq(whatsappCreditOrders.id, orderId));
  if (!order) throw new DomainError("Pedido de créditos não encontrado.");
  if (order.status === "cancelado") throw new DomainError("Pedido de créditos cancelado.");
  const lotId = await grantCredits(db, {
    organizationId: order.organizationId, kind: order.kind, quantity: order.quantity,
    source: `pacote:${order.packageCode}`, sourceKey: `pedido:${order.id}`, expiresAt: addMonths(now, 12), now,
  });
  if (order.status !== "pago") {
    await db.update(whatsappCreditOrders).set({ status: "pago", paymentRef, paidAt: now.toISOString() }).where(eq(whatsappCreditOrders.id, order.id));
  }
  return lotId;
}

// Pacote Automação: créditos do mês, sem acumular. Idempotente por competência.
export async function grantAutomationCredits(db: DB, organizationId: string, period: string, now = new Date()) {
  if (!/^\d{4}-\d{2}$/.test(period)) throw new DomainError("Competência inválida.");
  const [year, month] = period.split("-").map(Number);
  const expiresAt = new Date(Date.UTC(year, month, 1)); // primeiro dia do mês seguinte
  await grantCredits(db, { organizationId, kind: "marketing", quantity: AUTOMATION_PLAN.marketing, source: "pacote-automacao", sourceKey: `automacao:${period}:marketing`, expiresAt, now });
  await grantCredits(db, { organizationId, kind: "atendimento", quantity: AUTOMATION_PLAN.atendimento, source: "pacote-automacao", sourceKey: `automacao:${period}:atendimento`, expiresAt, now });
  const settings = await loadWhatsAppSettings(db, organizationId);
  await saveWhatsAppSettings(db, organizationId, { ...settings, automationActiveUntil: expiresAt.toISOString() }, now);
}

export async function loadWhatsAppSettings(db: DB, organizationId: string) {
  const [row] = await db.select().from(whatsappSettings).where(eq(whatsappSettings.organizationId, organizationId));
  return row ?? {
    organizationId, enabled: false, recoveryEnabled: false, senderMode: "plataforma" as const,
    templateMarketing: "", templateUtility: "", templateService: "", templateLanguage: "pt_BR",
    dailyCap: 200, automationActiveUntil: "", updatedAt: "",
  };
}

export async function saveWhatsAppSettings(db: DB, organizationId: string, input: Partial<typeof whatsappSettings.$inferInsert>, now = new Date()) {
  const current = await loadWhatsAppSettings(db, organizationId);
  const values = { ...current, ...input, organizationId, dailyCap: Math.min(5000, Math.max(1, Math.trunc(input.dailyCap ?? current.dailyCap))), updatedAt: now.toISOString() };
  await db.insert(whatsappSettings).values(values).onConflictDoUpdate({ target: whatsappSettings.organizationId, set: values });
  return values;
}

export function templateFor(settings: Awaited<ReturnType<typeof loadWhatsAppSettings>>, kind: WhatsAppCreditKind): string {
  return kind === "marketing" ? settings.templateMarketing : kind === "utilidade" ? settings.templateUtility : settings.templateService;
}

// Reserva FIFO pelo lote que vence primeiro. Devolve null sem saldo: quem chama
// não envia e não debita nada.
export async function reserveCredit(db: DB, input: { organizationId: string; kind: WhatsAppCreditKind; messageId: string; cycle: number; now?: Date }): Promise<string | null> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const lots = await tx.select().from(whatsappCreditLots)
      .where(and(eq(whatsappCreditLots.organizationId, input.organizationId), eq(whatsappCreditLots.kind, input.kind), gt(whatsappCreditLots.expiresAt, now.toISOString())))
      .orderBy(asc(whatsappCreditLots.expiresAt), asc(whatsappCreditLots.createdAt));
    for (const lot of lots) {
      const state = await lotState(tx as unknown as DB, lot);
      if (state.available <= 0) continue;
      await tx.insert(whatsappCreditEntries).values({
        id: randomUUID(), organizationId: input.organizationId, lotId: lot.id, kind: input.kind, entryKind: "reserva",
        quantity: 1, messageId: input.messageId, reason: "reserva de envio", sourceKey: `reserva:${input.messageId}:${input.cycle}`, createdAt: now.toISOString(),
      }).onConflictDoNothing();
      return lot.id;
    }
    return null;
  });
}

async function settleReservation(db: DB, messageId: string, entryKind: "consumo" | "liberacao", reason: string, now: Date) {
  const [message] = await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, messageId));
  if (!message?.creditLotId) return false;
  const [inserted] = await db.insert(whatsappCreditEntries).values({
    id: randomUUID(), organizationId: message.organizationId, lotId: message.creditLotId, kind: message.kind,
    entryKind, quantity: 1, messageId, reason, sourceKey: `${entryKind}:${messageId}:${message.reservationCycle}`, createdAt: now.toISOString(),
  }).onConflictDoNothing().returning({ id: whatsappCreditEntries.id });
  return Boolean(inserted);
}

export const consumeCredit = (db: DB, messageId: string, now = new Date()) => settleReservation(db, messageId, "consumo", "mensagem entregue", now);
export const releaseCredit = (db: DB, messageId: string, reason = "envio falhou", now = new Date()) => settleReservation(db, messageId, "liberacao", reason, now);

// Expiração e aviso de 30 dias. Aviso vira evento de outbox uma única vez por lote.
export async function maintainWhatsAppCredits(db: DB, now = new Date()) {
  const lots = await db.select().from(whatsappCreditLots).orderBy(asc(whatsappCreditLots.expiresAt));
  let expired = 0;
  let warnings = 0;
  for (const lot of lots) {
    const state = await lotState(db, lot);
    if (state.available <= 0) continue;
    const expiresAt = new Date(lot.expiresAt);
    if (expiresAt <= now) {
      const [inserted] = await db.insert(whatsappCreditEntries).values({
        id: randomUUID(), organizationId: lot.organizationId, lotId: lot.id, kind: lot.kind, entryKind: "expiracao",
        quantity: state.available, messageId: "", reason: "validade encerrada", sourceKey: `expiracao:${lot.id}`, createdAt: now.toISOString(),
      }).onConflictDoNothing().returning({ id: whatsappCreditEntries.id });
      if (inserted) expired += state.available;
    } else if (expiresAt.getTime() - now.getTime() <= 30 * 86400_000) {
      const [inserted] = await db.insert(whatsappCreditEntries).values({
        id: randomUUID(), organizationId: lot.organizationId, lotId: lot.id, kind: lot.kind, entryKind: "aviso_expiracao",
        quantity: state.available, messageId: "", reason: "vence em até 30 dias", sourceKey: `aviso-expiracao:${lot.id}`, createdAt: now.toISOString(),
      }).onConflictDoNothing().returning({ id: whatsappCreditEntries.id });
      if (inserted) {
        warnings += 1;
        await enqueueOutbox(db, {
          organizationId: lot.organizationId, topic: "whatsapp.creditos.aviso_expiracao", dedupeKey: lot.id,
          payload: { lotId: lot.id, kind: lot.kind, quantity: state.available, expiresAt: lot.expiresAt }, now,
        });
      }
    }
  }
  return { expired, warnings };
}

export async function listCreditOrders(db: DB, organizationId: string) {
  return db.select().from(whatsappCreditOrders).where(eq(whatsappCreditOrders.organizationId, organizationId));
}

export async function expiringLots(db: DB, organizationId: string, now = new Date()) {
  const lots = await db.select().from(whatsappCreditLots)
    .where(and(eq(whatsappCreditLots.organizationId, organizationId), gt(whatsappCreditLots.expiresAt, now.toISOString()), lte(whatsappCreditLots.expiresAt, new Date(now.getTime() + 30 * 86400_000).toISOString())))
    .orderBy(asc(whatsappCreditLots.expiresAt));
  const out = [];
  for (const lot of lots) {
    const state = await lotState(db, lot);
    if (state.available > 0) out.push({ ...lot, available: state.available });
  }
  return out;
}
