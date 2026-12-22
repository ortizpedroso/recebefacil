process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { startCheckout } from "./asaas-checkout";
import { handleAsaasWebhook } from "./asaas-webhook";
import { canReceiveOnlineNow, listSubscribers, loadAccess, loadSubscription } from "./billing";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { discountedCents, monthlyCents } from "./offer";
import { createPromotion, currentPromotion, endPromotion, offerFor, parsePromotionForm } from "./promotions";
import { organizations, platformInvoices, subscriptions } from "./schema";
import { choosePlan, grantCourtesy, revokeCourtesy, settlePlanPrice } from "./subscription";
import { chargeRow, configurePlatform, fakeAsaas, integratedCharge, paymentEvent, webhookRequest, type FakeAsaas } from "./test-asaas";
import { addOrganization, testDatabase } from "./test-support";

const NOW = new Date("2026-11-17T15:00:00Z");
const TODAY = "2026-11-17";
const PRICES = { planGestaoCents: 4990, planIntegradoCents: 3990 };

// Campanha é global (uma por vez), então cada teste ganha o seu banco.
async function world() {
  const db = await testDatabase();
  const token = await configurePlatform(db);
  let fakes = 0;
  const newFake = () => fakeAsaas({ idPrefix: `p${(fakes += 1)}_` });
  const deps = (fake: FakeAsaas) => ({ fetch: fake.fetch, now: NOW });
  const deliver = async (body: unknown, fake: FakeAsaas) => (await handleAsaasWebhook(webhookRequest(body, token), { db, fetch: fake.fetch, now: NOW })).status;
  return { db, newFake, deps, deliver };
}

async function merchant(db: DB, id: string) {
  await addOrganization(db, id);
  await db.update(organizations).set({ document: "34.567.890/0001-30", email: "loja@exemplo.com", phone: "(11) 98877-1020" }).where(eq(organizations.id, id));
  const [org] = await db.select().from(organizations).where(eq(organizations.id, id));
  return org;
}

const subscriptionOf = async (db: DB, organizationId: string) => (await db.select().from(subscriptions).where(eq(subscriptions.organizationId, organizationId)))[0];
const remoteOf = (fake: FakeAsaas, organizationId: string) => [...fake.subscriptions.values()].find((row) => row.externalReference === `sub:${organizationId}`);

const blackFriday = (overrides: Record<string, unknown> = {}) => parsePromotionForm({ name: "Black Friday", percentOff: "50", months: "3", startsOn: "2026-11-10", endsOn: "2026-11-30", maxSignups: "", ...overrides });

test("a mensalidade com desconto vale até a última mensalidade com desconto ser paga, depois volta ao preço cheio", () => {
  const discount = { discountPercent: 50, discountMonths: 3 };
  assert.deepEqual([0, 1, 2, 3, 4].map((paid) => monthlyCents(3990, discount, paid)), [1995, 1995, 1995, 3990, 3990]);
  assert.equal(monthlyCents(3990, { discountPercent: 0, discountMonths: 0 }, 0), 3990);
  assert.equal(discountedCents(4990, 15), 4242);
});

test("cortesia: a empresa vende e recebe pelo Asaas sem plano, e a assinatura viva no Asaas é cancelada", async () => {
  const { db, newFake, deps } = await world();
  const fake = newFake();
  const org = await merchant(db, "org-cortesia");
  await choosePlan(db, org.id, "integrado", {}, deps(fake));
  const remote = remoteOf(fake, org.id);
  assert.ok(remote && !remote.deleted);

  await grantCourtesy(db, org.id, null, "dono@exemplo.com", deps(fake));
  assert.equal(remote.deleted, true, "não gera mais mensalidade no Asaas");
  const { access } = await loadAccess(db, org, NOW);
  assert.deepEqual({ state: access.state, canSell: access.canSell }, { state: "cortesia", canSell: true });
  assert.equal(await canReceiveOnlineNow(db, org, NOW), true);
  await assert.rejects(() => choosePlan(db, org.id, "gestao", {}, deps(fake)), (error) => error instanceof DomainError && /cortesia/.test(error.message));
  const [row] = (await listSubscribers(db, TODAY)).filter((subscriber) => subscriber.organizationId === org.id);
  assert.deepEqual({ state: row.state, courtesy: row.courtesy, endsOn: row.courtesyEndsOn }, { state: "cortesia", courtesy: true, endsOn: null });

  await revokeCourtesy(db, org.id);
  assert.notEqual((await loadAccess(db, org, NOW)).access.state, "cortesia", "sem cortesia, volta à situação do plano");
});

test("cortesia com prazo acaba sozinha no dia seguinte ao fim, e não aceita data no passado", async () => {
  const { db, newFake, deps } = await world();
  const org = await merchant(db, "org-prazo");
  await grantCourtesy(db, org.id, "2026-11-20", "dono@exemplo.com", deps(newFake()));
  assert.equal((await loadAccess(db, org, new Date("2026-11-20T15:00:00Z"))).access.state, "cortesia");
  assert.notEqual((await loadAccess(db, org, new Date("2026-11-21T15:00:00Z"))).access.state, "cortesia");
  await assert.rejects(() => grantCourtesy(db, org.id, "2026-11-01", "dono@exemplo.com", deps(newFake())), DomainError);
});

test("cortesia não paga margem: no mesmo Pix de R$ 100, o lojista recebe R$ 0,50 a mais", async () => {
  const { db, newFake, deps } = await world();
  const fake = newFake();
  const splitOf = async (chargeId: string) => {
    await startCheckout(db, { chargeId, method: "pix" }, deps(fake));
    const payment = fake.payments.get((await chargeRow(db, chargeId)).asaasPaymentId ?? "");
    return Math.round((payment?.split[0]?.fixedValue ?? 0) * 100);
  };
  const paying = await integratedCharge(db, "org-com-margem");
  const courtesy = await integratedCharge(db, "org-sem-margem");
  await grantCourtesy(db, courtesy.org, null, "dono@exemplo.com", deps(fake));
  const withMargin = await splitOf(paying.chargeId);
  const withoutMargin = await splitOf(courtesy.chargeId);
  assert.equal(withoutMargin, 10_000 - 199, "só a taxa do Asaas sai");
  assert.equal(withoutMargin - withMargin, 100);
});

test("campanha: quem contrata no período paga com desconto nas mensalidades escolhidas e depois o preço cheio", async () => {
  const { db, newFake, deps, deliver } = await world();
  const fake = newFake();
  const promotionId = await createPromotion(db, blackFriday(), PRICES, TODAY, NOW);
  const org = await merchant(db, "org-black");
  const offer = await offerFor(db, org.id, null, TODAY);
  assert.deepEqual({ percent: offer?.percentOff, months: offer?.months }, { percent: 50, months: 3 });

  const choice = await choosePlan(db, org.id, "integrado", {}, deps(fake));
  assert.deepEqual(choice, { kind: "pay", amountCents: 1995 });
  const sub = await subscriptionOf(db, org.id);
  assert.deepEqual({ promotionId: sub.promotionId, percent: sub.discountPercent, months: sub.discountMonths }, { promotionId, percent: 50, months: 3 });
  const remote = remoteOf(fake, org.id);
  assert.ok(remote);
  assert.equal(remote.value, 19.95);

  const pay = async (dueDate: string | null) => {
    const payment = dueDate ? fake.renew(remote.id, dueDate) : [...fake.payments.values()].find((row) => row.subscription === remote.id);
    assert.ok(payment);
    fake.settle(payment.id, "RECEIVED", payment.dueDate);
    assert.equal(await deliver(paymentEvent("PAYMENT_RECEIVED", payment.id), fake), 200);
    return payment.value;
  };
  assert.equal(await pay(null), 19.95);
  assert.equal(await pay("2026-12-17"), 19.95);
  assert.equal(remote.value, 19.95, "ainda falta uma mensalidade com desconto");
  assert.equal(await pay("2027-01-17"), 19.95);
  assert.equal(remote.value, 39.9, "depois da 3ª paga, o Asaas cobra o preço cheio");
  assert.equal(fake.renew(remote.id, "2027-02-17").value, 39.9);
  assert.equal(await settlePlanPrice(db, org.id, deps(fake)), false, "chamada de novo, não muda nada");
});

test("campanha: trocar de plano mantém o percentual, e quem já pagou mensalidade ou está em cortesia não leva desconto", async () => {
  const { db, newFake, deps } = await world();
  const fake = newFake();
  await createPromotion(db, blackFriday(), PRICES, TODAY, NOW);

  const switching = await merchant(db, "org-troca");
  await choosePlan(db, switching.id, "integrado", {}, deps(fake));
  await choosePlan(db, switching.id, "gestao", {}, deps(fake));
  assert.equal(remoteOf(fake, switching.id)?.value, 24.95, "50% de R$ 49,90");

  const veteran = await merchant(db, "org-veterana");
  const sub = await loadSubscription(db, veteran, NOW);
  assert.ok(sub);
  await db.insert(platformInvoices).values({ id: "fatura-antiga", organizationId: veteran.id, subscriptionId: sub.id, amountCents: 3990, status: "paga", dueOn: "2026-01-10", paidOn: "2026-01-10" });
  assert.equal(await offerFor(db, veteran.id, sub, TODAY), null);
  await choosePlan(db, veteran.id, "integrado", {}, deps(fake));
  assert.equal(remoteOf(fake, veteran.id)?.value, 39.9);
  assert.equal((await subscriptionOf(db, veteran.id)).discountPercent, 0);

  const guest = await merchant(db, "org-convidada");
  await grantCourtesy(db, guest.id, null, "dono@exemplo.com", deps(fake));
  assert.equal(await offerFor(db, guest.id, null, TODAY), null);
});

test("campanha: uma por vez, sem deixar a mensalidade abaixo do mínimo do Asaas, e o limite de vagas vale", async () => {
  const { db, newFake, deps } = await world();
  const fake = newFake();
  await assert.rejects(() => createPromotion(db, blackFriday({ percentOff: "90" }), PRICES, TODAY, NOW), (error) => error instanceof DomainError && /R\$ 5,00/.test(error.message));
  await createPromotion(db, blackFriday({ maxSignups: "1" }), PRICES, TODAY, NOW);
  await assert.rejects(() => createPromotion(db, blackFriday({ name: "Natal", startsOn: "2026-11-25", endsOn: "2026-12-25" }), PRICES, TODAY, NOW), (error) => error instanceof DomainError && /Só uma campanha/.test(error.message));
  assert.throws(() => blackFriday({ endsOn: "2026-11-01" }), DomainError);

  const first = await merchant(db, "org-primeira");
  await choosePlan(db, first.id, "integrado", {}, deps(fake));
  assert.equal(remoteOf(fake, first.id)?.value, 19.95);
  assert.equal(await currentPromotion(db, TODAY), null, "a única vaga foi usada");
  const second = await merchant(db, "org-segunda");
  await choosePlan(db, second.id, "integrado", {}, deps(fake));
  assert.equal(remoteOf(fake, second.id)?.value, 39.9);
});

test("campanha: encerrar tira do ar sem tirar o desconto de quem já contratou", async () => {
  const { db, newFake, deps } = await world();
  const fake = newFake();
  const promotionId = await createPromotion(db, blackFriday(), PRICES, TODAY, NOW);
  const org = await merchant(db, "org-entrou");
  await choosePlan(db, org.id, "integrado", {}, deps(fake));

  await endPromotion(db, promotionId, TODAY);
  assert.equal(await currentPromotion(db, TODAY), null);
  assert.equal((await subscriptionOf(db, org.id)).discountPercent, 50);
  assert.equal(await settlePlanPrice(db, org.id, deps(fake)), false, "a mensalidade com desconto segue");
  assert.equal(remoteOf(fake, org.id)?.value, 19.95);

  const late = await merchant(db, "org-atrasada");
  await choosePlan(db, late.id, "integrado", {}, deps(fake));
  assert.equal(remoteOf(fake, late.id)?.value, 39.9, "depois de encerrada, contrata pelo preço cheio");
});
