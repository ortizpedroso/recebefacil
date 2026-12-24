import assert from "node:assert/strict";
import test from "node:test";
import { addBusinessDays, decideRefundMediation } from "./refund-mediation";

const receivedAt = new Date("2026-12-20T12:00:00Z");
const requestedAt = new Date("2026-12-22T12:00:00Z");

test("arrependimento legal: lojista tem 24h; vencido sem ação, plataforma reembolsa e debita", () => {
  const waiting = decideRefundMediation({ reason: "arrependimento", requestedAt, receivedAt, merchantAction: null, now: new Date("2026-12-23T11:00:00Z") });
  assert.equal(waiting.state, "aguardando-lojista");
  assert.equal(waiting.merchantDeadlineAt?.toISOString(), "2026-12-23T12:00:00.000Z");

  const expired = decideRefundMediation({ reason: "arrependimento", requestedAt, receivedAt, merchantAction: null, now: new Date("2026-12-23T12:00:00Z") });
  assert.equal(expired.state, "reembolsar-agora");
  assert.equal(expired.refundBuyerInFull, true);
  assert.equal(expired.debitMerchant, true);
  assert.equal(expired.returnPlatformMarkup, true);
});

test("arrependimento legal recusado pelo lojista não trava o comprador", () => {
  const decision = decideRefundMediation({ reason: "arrependimento", requestedAt, receivedAt, merchantAction: "recusou", now: requestedAt });
  assert.equal(decision.state, "reembolsar-agora");
  assert.equal(decision.legalRegret, true);
});

test("fora dos 7 dias, arrependimento vira mediação com prova, sem automático", () => {
  const late = new Date("2026-12-28T12:00:01Z");
  const decision = decideRefundMediation({ reason: "arrependimento", requestedAt: late, receivedAt, merchantAction: null, now: late });
  assert.equal(decision.state, "mediacao-com-prova");
  assert.equal(decision.refundBuyerInFull, false);
});

test("garantia: 72 horas úteis pulando o fim de semana; vencido vira mediação", () => {
  // Sexta 2026-12-25 12h UTC + 3 dias úteis = quarta 2026-12-30 12h UTC.
  assert.equal(addBusinessDays(new Date("2026-12-25T12:00:00Z"), 3).toISOString(), "2026-12-30T12:00:00.000Z");
  const decision = decideRefundMediation({
    reason: "garantia",
    requestedAt: new Date("2026-12-25T12:00:00Z"),
    receivedAt,
    merchantAction: null,
    now: new Date("2026-12-30T12:00:00Z"),
  });
  assert.equal(decision.state, "mediacao-com-prova");
  assert.equal(decision.returnPlatformMarkup, false);
});

test("lojista aprovou: reembolsa agora em qualquer motivo", () => {
  const decision = decideRefundMediation({ reason: "defeito", requestedAt, receivedAt, merchantAction: "aprovou", now: requestedAt });
  assert.equal(decision.state, "reembolsar-agora");
  assert.equal(decision.debitMerchant, true);
});
