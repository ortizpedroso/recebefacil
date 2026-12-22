import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray } from "drizzle-orm";
import { decryptSecret, SecretUnreadableError } from "./crypto";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { enqueueOutbox, processOutbox, type OutboxEvent } from "./outbox";
import { clients, organizations, whatsappAccounts, whatsappMessages, type WhatsAppCreditKind } from "./schema";
import { loadWhatsAppSettings, releaseCredit, reserveCredit, templateFor } from "./whatsapp-credits";
import { platformCredentials, sendWhatsAppTemplate, validWhatsApp, whatsAppNumber, type WhatsAppCredentials } from "./whatsapp";

export const WHATSAPP_SEND_TOPIC = "whatsapp.envio";
export const WHATSAPP_BUSINESS_START_HOUR = 8;
export const WHATSAPP_BUSINESS_END_HOUR = 20;

export function hourInTimezone(date: Date, timezone: string): number {
  try {
    return Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(date));
  } catch {
    return date.getUTCHours();
  }
}
export function inBusinessHours(date: Date, timezone: string): boolean {
  const hour = hourInTimezone(date, timezone);
  return hour >= WHATSAPP_BUSINESS_START_HOUR && hour < WHATSAPP_BUSINESS_END_HOUR;
}
// Empurra para as 8h locais seguintes (aproximação por busca de hora, cobre fusos do Brasil).
export function nextBusinessTime(date: Date, timezone: string): Date {
  if (inBusinessHours(date, timezone)) return date;
  const next = new Date(date);
  next.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 30; i += 1) {
    next.setUTCHours(next.getUTCHours() + 1);
    if (hourInTimezone(next, timezone) === WHATSAPP_BUSINESS_START_HOUR) return next;
  }
  return next;
}

export async function queueWhatsAppMessage(db: DB, input: {
  organizationId: string; clientId?: string; chargeId?: string; saleId?: string;
  kind: WhatsAppCreditKind; purpose: string; to: string; parameters: string[];
  dedupeKey: string; availableAt?: Date; now?: Date;
}): Promise<string> {
  if (!validWhatsApp(input.to)) throw new DomainError("WhatsApp do destinatário inválido.");
  const now = input.now ?? new Date();
  const [existing] = await db.select().from(whatsappMessages)
    .where(and(eq(whatsappMessages.organizationId, input.organizationId), eq(whatsappMessages.dedupeKey, input.dedupeKey)));
  if (existing) return existing.id;
  const id = randomUUID();
  const [inserted] = await db.insert(whatsappMessages).values({
    id, organizationId: input.organizationId, clientId: input.clientId ?? "", chargeId: input.chargeId ?? "",
    saleId: input.saleId ?? "", kind: input.kind, purpose: input.purpose, templateName: "",
    toPhone: whatsAppNumber(input.to), parameters: JSON.stringify(input.parameters.slice(0, 10)),
    status: "pendente", dedupeKey: input.dedupeKey, createdAt: now.toISOString(), updatedAt: now.toISOString(),
  }).onConflictDoNothing().returning({ id: whatsappMessages.id });
  if (!inserted) {
    const [row] = await db.select().from(whatsappMessages)
      .where(and(eq(whatsappMessages.organizationId, input.organizationId), eq(whatsappMessages.dedupeKey, input.dedupeKey)));
    return row.id;
  }
  await enqueueOutbox(db, {
    organizationId: input.organizationId, topic: WHATSAPP_SEND_TOPIC, dedupeKey: id,
    payload: { messageId: id }, now, availableAt: input.availableAt ?? now,
  });
  return id;
}

async function credentialsFor(db: DB, organizationId: string, senderMode: string, env: Record<string, string | undefined>): Promise<WhatsAppCredentials | null> {
  if (senderMode === "lojista") {
    const [account] = await db.select().from(whatsappAccounts).where(eq(whatsappAccounts.organizationId, organizationId));
    if (!account) return null;
    try {
      return { token: decryptSecret(account.accessTokenEnc), phoneNumberId: account.phoneNumberId };
    } catch (error) {
      if (error instanceof SecretUnreadableError) return null;
      throw error;
    }
  }
  // Plataforma: variáveis de ambiente têm precedência; senão, token cifrado nas configurações.
  if (env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
    return { token: env.WHATSAPP_ACCESS_TOKEN, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID };
  }
  return platformCredentials(db);
}

async function mark(db: DB, id: string, values: Partial<typeof whatsappMessages.$inferInsert>, now: Date) {
  await db.update(whatsappMessages).set({ ...values, updatedAt: now.toISOString() }).where(eq(whatsappMessages.id, id));
}

// Envia uma mensagem da fila. Sem configuração, sem template, fora de horário
// comercial (marketing) ou sem saldo: não envia e não debita. Falha da Meta
// libera a reserva e deixa o outbox tentar de novo.
export async function sendQueuedWhatsApp(db: DB, messageId: string, deps: { now?: Date; fetch?: typeof fetch; env?: Record<string, string | undefined> } = {}) {
  const now = deps.now ?? new Date();
  const [message] = await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, messageId));
  if (!message || ["enviado", "entregue", "lido", "cancelada", "sem_saldo", "opt_out"].includes(message.status)) return;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, message.organizationId));
  const settings = await loadWhatsAppSettings(db, message.organizationId);
  if (!settings.enabled) { await mark(db, message.id, { status: "desligado", error: "WhatsApp desligado nas configurações." }, now); return; }
  const template = templateFor(settings, message.kind);
  if (!template) { await mark(db, message.id, { status: "sem_template", error: "Template aprovado não configurado." }, now); return; }
  if (message.clientId) {
    const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, message.organizationId), eq(clients.id, message.clientId)));
    if (client?.optOutWhatsapp || client?.optOutReminders) { await mark(db, message.id, { status: "opt_out" }, now); return; }
  }
  if (message.kind === "marketing" && org && !inBusinessHours(now, org.timezone)) {
    await mark(db, message.id, { status: "aguardando_horario", error: "Fora do horário comercial." }, now);
    await enqueueOutbox(db, {
      organizationId: message.organizationId, topic: WHATSAPP_SEND_TOPIC,
      dedupeKey: `${message.id}:horario:${now.toISOString().slice(0, 13)}`, payload: { messageId: message.id },
      now, availableAt: nextBusinessTime(now, org.timezone),
    });
    return;
  }
  // Teto diário anti-spam por lojista e no máximo 1 marketing/dia por cliente.
  const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
  const sentToday = await db.select().from(whatsappMessages).where(and(
    eq(whatsappMessages.organizationId, message.organizationId),
    inArray(whatsappMessages.status, ["enviado", "entregue", "lido"]),
    gte(whatsappMessages.updatedAt, dayStart.toISOString()),
  ));
  if (sentToday.length >= settings.dailyCap) { await mark(db, message.id, { status: "teto_diario", error: "Teto diário de mensagens atingido." }, now); return; }
  if (message.kind === "marketing" && message.clientId && sentToday.some((row) => row.clientId === message.clientId && row.kind === "marketing" && row.id !== message.id)) {
    await mark(db, message.id, { status: "teto_cliente", error: "Cliente já recebeu marketing hoje." }, now); return;
  }
  const credentials = await credentialsFor(db, message.organizationId, settings.senderMode, deps.env ?? process.env);
  if (!credentials) { await mark(db, message.id, { status: "sem_configuracao", error: "Número/token do WhatsApp não configurado." }, now); return; }

  const cycle = message.reservationCycle + 1;
  const lotId = await reserveCredit(db, { organizationId: message.organizationId, kind: message.kind, messageId: message.id, cycle, now });
  if (!lotId) { await mark(db, message.id, { status: "sem_saldo", error: "Sem créditos. Compre um pacote para enviar." }, now); return; }
  await mark(db, message.id, { status: "reservado", creditLotId: lotId, reservationCycle: cycle, templateName: template, attempts: message.attempts + 1 }, now);
  const parameters = JSON.parse(message.parameters || "[]") as string[];
  const result = await sendWhatsAppTemplate(credentials, { to: message.toPhone, template, language: settings.templateLanguage, parameters }, { fetch: deps.fetch ?? globalThis.fetch });
  if (!result.ok) {
    await releaseCredit(db, message.id, result.error, now);
    await mark(db, message.id, { status: "falhou", error: result.error }, now);
    throw new Error(result.error); // outbox tenta de novo com espera crescente
  }
  await mark(db, message.id, { status: "enviado", providerMessageId: result.messageId, error: "" }, now);
}

export async function processWhatsAppQueue(db: DB, deps: { now?: Date; fetch?: typeof fetch; env?: Record<string, string | undefined>; limit?: number } = {}) {
  return processOutbox(db, {
    [WHATSAPP_SEND_TOPIC]: async (event: OutboxEvent) => {
      const payload = JSON.parse(event.payload) as { messageId?: string };
      if (payload.messageId) await sendQueuedWhatsApp(db, payload.messageId, deps);
    },
  }, { now: deps.now, limit: deps.limit, topics: [WHATSAPP_SEND_TOPIC] });
}
