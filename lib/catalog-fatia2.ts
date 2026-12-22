import { createHmac } from "node:crypto";

// Fatia 2: regras puras de cupom, UTM, pixel e assinatura de webhook.
// Dinheiro sempre recalculado no servidor; o navegador só informa código e escolhas.

export type CouponRule = { kind: string; value: number; validFrom: string; validUntil: string; maxUses: number | null; usedCount: number; active: boolean };

export function couponDiscountCents(coupon: CouponRule, subtotalCents: number, today: string): number | null {
  if (!coupon.active) return null;
  if (coupon.validFrom && today < coupon.validFrom) return null;
  if (coupon.validUntil && today > coupon.validUntil) return null;
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) return null;
  if (subtotalCents <= 0) return null;
  const raw = coupon.kind === "percentual" ? Math.floor((subtotalCents * coupon.value) / 100) : coupon.value;
  // Cupom nunca derruba a venda abaixo da venda mínima de R$ 19,90.
  const discount = Math.min(raw, subtotalCents - 1990);
  return discount > 0 ? discount : null;
}

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;
export function sanitizeUtm(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of UTM_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === "string" && value.trim()) out[key] = value.trim().slice(0, 120);
  }
  return out;
}

// IDs de pixel são públicos por natureza; validamos formato para não injetar script arbitrário.
export function validPixelId(value: string): boolean {
  return value === "" || /^[A-Za-z0-9_-]{4,64}$/.test(value);
}

export function signWebhook(secret: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function validWebhookUrl(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}
