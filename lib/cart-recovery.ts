import { and, eq } from "drizzle-orm";
import type { DB } from "./db";
import { sendEmail, type MailDeps } from "./mailer";
import { cents, formatBRL } from "./money";
import { enqueueOutbox, processOutbox, type OutboxEvent } from "./outbox";
import { EMAIL_PATTERN } from "./reminder-email";
import { charges, clients, organizations, saleItems } from "./schema";
import { signToken, verifyToken } from "./secret";
import { loadWhatsAppSettings } from "./whatsapp-credits";
import { nextBusinessTime, queueWhatsAppMessage, sendQueuedWhatsApp, WHATSAPP_SEND_TOPIC } from "./whatsapp-send";

// Recuperação de carrinho por e-mail próprio via outbox: 30min, 3h, 24h e 72h
// no máximo. Para ao pagar, cancelar ou pedir para não receber (opt-out).
export const CART_RECOVERY_TOPIC = "carrinho.recuperacao";
export const CART_RECOVERY_WHATSAPP_TOPIC = "carrinho.recuperacao.whatsapp";
// WhatsApp só em 2 dos 4 passos do e-mail, para não duplicar a cobrança no mesmo instante.
export const CART_RECOVERY_WHATSAPP_STEPS = [1, 2];
export const CART_RECOVERY_OFFSETS_MS = [30 * 60_000, 3 * 3600_000, 24 * 3600_000, 72 * 3600_000];

export async function scheduleCartRecovery(db: DB, input: { organizationId: string; chargeId: string; saleId: string; now?: Date }) {
  const now = input.now ?? new Date();
  for (const [step, offset] of CART_RECOVERY_OFFSETS_MS.entries()) {
    await enqueueOutbox(db, {
      organizationId: input.organizationId, topic: CART_RECOVERY_TOPIC, dedupeKey: `${input.chargeId}:${step}`,
      payload: { chargeId: input.chargeId, saleId: input.saleId, step }, now, availableAt: new Date(now.getTime() + offset),
    });
    if (CART_RECOVERY_WHATSAPP_STEPS.includes(step)) {
      await enqueueOutbox(db, {
        organizationId: input.organizationId, topic: CART_RECOVERY_WHATSAPP_TOPIC, dedupeKey: `${input.chargeId}:whatsapp:${step}`,
        payload: { chargeId: input.chargeId, saleId: input.saleId, step }, now, availableAt: new Date(now.getTime() + offset),
      });
    }
  }
}

export function optOutToken(clientId: string): string { return signToken(`optout:${clientId}`); }
export async function applyOptOut(db: DB, token: string): Promise<boolean> {
  const payload = verifyToken(token);
  if (!payload?.startsWith("optout:")) return false;
  const clientId = payload.slice("optout:".length);
  const rows = await db.update(clients).set({ optOutReminders: true, optOutWhatsapp: true }).where(eq(clients.id, clientId)).returning({ id: clients.id });
  return rows.length > 0;
}

async function sendRecovery(db: DB, event: OutboxEvent, deps: { mail?: MailDeps; origin?: string }) {
  const payload = JSON.parse(event.payload) as { chargeId?: string; saleId?: string; step?: number };
  if (!payload.chargeId || !payload.saleId) return;
  const [charge] = await db.select().from(charges).where(and(eq(charges.organizationId, event.organizationId), eq(charges.id, payload.chargeId)));
  // Pagou ou cancelou: a régua para aqui, sem enviar nada.
  if (!charge || charge.status === "cancelada" || charge.paidCents >= charge.amountCents) return;
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, event.organizationId), eq(clients.id, charge.clientId)));
  const [org] = await db.select().from(organizations).where(eq(organizations.id, event.organizationId));
  if (!client || !org || client.optOutReminders || !EMAIL_PATTERN.test(client.email.trim())) return;
  const items = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, event.organizationId), eq(saleItems.saleId, payload.saleId)));
  const what = items.map((i) => i.description).join(", ") || "seu pedido";
  const origin = (deps.origin ?? process.env.APP_ORIGIN ?? "").replace(/\/$/, "");
  const link = origin ? `${origin}/pagar/${signToken(charge.id)}` : "";
  const optOut = origin ? `${origin}/api/recuperacao/${optOutToken(client.id)}` : "";
  const total = formatBRL(cents(charge.amountCents - charge.paidCents));
  const lines = [
    `Olá, ${client.name.trim().split(/\s+/)[0] || "tudo bem"}!`,
    "",
    `Você começou a compra de ${what} em ${org.tradeName}, no total de ${total}, e o pagamento ainda não foi concluído.`,
    ...(link ? ["", `Para continuar de onde parou: ${link}`] : []),
    "",
    "Se já pagou, desconsidere. Sem pegadinha: o total é o mesmo do checkout.",
    ...(optOut ? ["", `Não quer receber estes lembretes? ${optOut}`] : []),
  ];
  await sendEmail(db, { to: client.email.trim(), subject: `${org.tradeName}: sua compra ficou esperando`, text: lines.join("\n"), html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:16px"><p>${lines.join("<br>")}</p></div>` }, deps.mail);
}

async function sendRecoveryWhatsApp(db: DB, event: OutboxEvent, deps: { now?: Date; origin?: string; fetch?: typeof fetch; env?: Record<string, string | undefined> }) {
  const payload = JSON.parse(event.payload) as { chargeId?: string; saleId?: string; step?: number };
  if (!payload.chargeId || !payload.saleId) return;
  const settings = await loadWhatsAppSettings(db, event.organizationId);
  if (!settings.enabled || !settings.recoveryEnabled || !settings.templateMarketing) return;
  const [charge] = await db.select().from(charges).where(and(eq(charges.organizationId, event.organizationId), eq(charges.id, payload.chargeId)));
  if (!charge || charge.status === "cancelada" || charge.paidCents >= charge.amountCents) return;
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, event.organizationId), eq(clients.id, charge.clientId)));
  const [org] = await db.select().from(organizations).where(eq(organizations.id, event.organizationId));
  if (!client || !org || client.optOutWhatsapp || client.optOutReminders || !(client.whatsapp || client.phone)) return;
  const items = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, event.organizationId), eq(saleItems.saleId, payload.saleId)));
  const origin = (deps.origin ?? process.env.APP_ORIGIN ?? "").replace(/\/$/, "");
  const link = origin ? `${origin}/pagar/${signToken(charge.id)}` : "";
  const now = deps.now ?? new Date();
  const messageId = await queueWhatsAppMessage(db, {
    organizationId: event.organizationId, clientId: client.id, chargeId: charge.id, saleId: payload.saleId,
    kind: "marketing", purpose: "recuperacao_carrinho", to: client.whatsapp || client.phone,
    parameters: [client.name.trim().split(/\s+/)[0] || "tudo bem", items.map((i) => i.description).join(", ") || "seu pedido", formatBRL(cents(charge.amountCents - charge.paidCents)), link],
    dedupeKey: `recuperacao:${charge.id}:${payload.step ?? 0}`,
    availableAt: nextBusinessTime(now, org.timezone), now,
  });
  await sendQueuedWhatsApp(db, messageId, deps);
}

export async function processCartRecovery(db: DB, deps: { now?: Date; mail?: MailDeps; origin?: string; limit?: number; fetch?: typeof fetch; env?: Record<string, string | undefined> } = {}) {
  return processOutbox(db, {
    [CART_RECOVERY_TOPIC]: (event) => sendRecovery(db, event, deps),
    [CART_RECOVERY_WHATSAPP_TOPIC]: (event) => sendRecoveryWhatsApp(db, event, deps),
    [WHATSAPP_SEND_TOPIC]: async (event) => {
      const payload = JSON.parse(event.payload) as { messageId?: string };
      if (payload.messageId) await sendQueuedWhatsApp(db, payload.messageId, deps);
    },
  }, { now: deps.now, limit: deps.limit, topics: [CART_RECOVERY_TOPIC, CART_RECOVERY_WHATSAPP_TOPIC, WHATSAPP_SEND_TOPIC] });
}
