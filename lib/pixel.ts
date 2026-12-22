import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { decryptSecret } from "./crypto";
import type { DB } from "./db";
import { enqueueOutbox, type OutboxEvent } from "./outbox";
import { charges, clients, organizations, payments, saleItems, sales } from "./schema";

export const META_PURCHASE_TOPIC = "pixel.meta.purchase";

// Mesmo event_id no navegador e no servidor: a Meta deduplica e não conta
// a venda duas vezes. Nasce do pagamento, então Pix pago depois reusa o id.
export function purchaseEventId(paymentId: string): string {
  return `purchase:${paymentId}`;
}
export function checkoutEventId(productId: string, offerId = ""): string {
  return `checkout:${productId}${offerId ? `:${offerId}` : ""}`;
}
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
export const hashEmail = (email: string) => sha256(email.trim().toLowerCase());
export const hashPhone = (phone: string) => sha256(phone.replace(/\D/g, "").replace(/^0+/, ""));

export type MetaPurchasePayload = ReturnType<typeof metaPurchasePayload>;
export function metaPurchasePayload(input: {
  paymentId: string; amountCents: number; email?: string; phone?: string; eventTime: number; eventSourceUrl?: string; contents?: { id: string; quantity: number }[];
}) {
  return {
    data: [{
      event_name: "Purchase",
      event_time: input.eventTime,
      event_id: purchaseEventId(input.paymentId),
      action_source: "website",
      ...(input.eventSourceUrl ? { event_source_url: input.eventSourceUrl } : {}),
      user_data: {
        ...(input.email ? { em: [hashEmail(input.email)] } : {}),
        ...(input.phone ? { ph: [hashPhone(input.phone)] } : {}),
      },
      custom_data: {
        currency: "BRL",
        value: Math.round(input.amountCents) / 100,
        ...(input.contents?.length ? { content_type: "product", contents: input.contents } : {}),
      },
    }],
  };
}

export async function enqueueMetaPurchase(db: DB, organizationId: string, paymentId: string, chargeId: string, now?: Date) {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
  if (!org?.metaPixelId || !org.metaConversionsTokenEnc) return null;
  return enqueueOutbox(db, { organizationId, topic: META_PURCHASE_TOPIC, dedupeKey: paymentId, payload: { paymentId, chargeId }, now, availableAt: now });
}

export async function sendMetaPurchase(db: DB, event: OutboxEvent, fetchFn: typeof fetch = fetch, now = new Date()) {
  const payload = JSON.parse(event.payload) as { paymentId?: string; chargeId?: string };
  if (!payload.paymentId || !payload.chargeId) throw new Error("Evento de pixel sem pagamento.");
  const [found] = await db.select({ payment: payments, charge: charges, client: clients, org: organizations })
    .from(payments)
    .innerJoin(charges, eq(charges.id, payments.chargeId))
    .innerJoin(clients, eq(clients.id, charges.clientId))
    .innerJoin(organizations, eq(organizations.id, payments.organizationId))
    .where(and(eq(payments.organizationId, event.organizationId), eq(payments.id, payload.paymentId), eq(charges.id, payload.chargeId)));
  if (!found || found.payment.reversedAt) return;
  if (!found.org.metaPixelId || !found.org.metaConversionsTokenEnc) return;
  const items = found.charge.saleId
    ? await db.select().from(saleItems).where(and(eq(saleItems.organizationId, event.organizationId), eq(saleItems.saleId, found.charge.saleId)))
    : [];
  const body = metaPurchasePayload({
    paymentId: payload.paymentId,
    amountCents: found.payment.amountCents + found.payment.feeCents,
    email: found.client.email, phone: found.client.whatsapp || found.client.phone,
    eventTime: Math.floor(now.getTime() / 1000),
    contents: items.filter((i) => i.catalogItemId).map((i) => ({ id: i.catalogItemId!, quantity: i.quantity })),
  });
  const token = decryptSecret(found.org.metaConversionsTokenEnc);
  const response = await fetchFn(`https://graph.facebook.com/v21.0/${encodeURIComponent(found.org.metaPixelId)}/events`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Meta Conversions API respondeu ${response.status}.`);
}
