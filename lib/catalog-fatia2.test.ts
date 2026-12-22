import assert from "node:assert/strict";
import test from "node:test";
import { couponDiscountCents, sanitizeUtm, signWebhook, validPixelId, validWebhookUrl } from "./catalog-fatia2";

const base = { kind: "percentual", value: 10, validFrom: "", validUntil: "2026-12-31", maxUses: 2, usedCount: 0, active: true };
test("cupom percentual e fixo recalculados no servidor, sem zerar a venda", () => {
  assert.equal(couponDiscountCents(base, 10000, "2026-12-22"), 1000);
  assert.equal(couponDiscountCents({ ...base, kind: "fixo", value: 500 }, 10000, "2026-12-22"), 500);
  assert.equal(couponDiscountCents({ ...base, value: 100 }, 10000, "2026-12-22"), 8010, "cupom para na venda mínima de R$ 19,90");
});
test("cupom vencido, esgotado ou inativo é recusado", () => {
  assert.equal(couponDiscountCents(base, 10000, "2027-01-01"), null);
  assert.equal(couponDiscountCents({ ...base, usedCount: 2 }, 10000, "2026-12-22"), null);
  assert.equal(couponDiscountCents({ ...base, active: false }, 10000, "2026-12-22"), null);
});
test("UTM só guarda chaves conhecidas e pixel/webhook validam formato", () => {
  assert.deepEqual(sanitizeUtm({ utm_source: "instagram", senha: "x" }), { utm_source: "instagram" });
  assert.equal(validPixelId("1234567890"), true);
  assert.equal(validPixelId("<script>"), false);
  assert.equal(validWebhookUrl("https://exemplo.com/hook"), true);
  assert.equal(validWebhookUrl("http://exemplo.com/hook"), false);
  assert.match(signWebhook("segredo", "{}"), /^sha256=[0-9a-f]{64}$/);
});
