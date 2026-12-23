import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { handleAsaasWebhook } from "./asaas-webhook";
import { validateMetaTemplates } from "./meta-templates";
import {
  buyAutomationPlan, buyWhatsAppCredits, closeMonthlyMinimum, listPlatformCharges,
} from "./platform-billing";
import { financialEntries, organizations, outboxEvents, platformCharges, platformEntries, subscriptions } from "./schema";
import { configurePlatform, fakeAsaas, paymentEvent, VALID_CPF, webhookRequest } from "./test-asaas";
import { addOrganization, testDatabase } from "./test-support";
import { creditBalances } from "./whatsapp-credits";

const NOW = new Date("2026-12-23T15:00:00Z"); // 12h em São Paulo

async function setup(orgCreatedAt = "2026-10-01T12:00:00Z") {
  const db = await testDatabase();
  const token = await configurePlatform(db);
  const org = await addOrganization(db, "org-cobranca");
  await db.update(organizations).set({ document: VALID_CPF, email: "loja@exemplo.com", createdAt: orgCreatedAt }).where(eq(organizations.id, org));
  const fake = fakeAsaas();
  return { db, token, org, fake, deps: { fetch: fake.fetch, now: NOW } };
}

async function deliver(db: Awaited<ReturnType<typeof testDatabase>>, token: string, fake: ReturnType<typeof fakeAsaas>, paymentId: string, event = "PAYMENT_RECEIVED") {
  const payment = fake.payments.get(paymentId)!;
  const response = await handleAsaasWebhook(
    webhookRequest(paymentEvent(event, paymentId, { externalReference: payment.externalReference }), token),
    { db, fetch: fake.fetch, now: NOW },
  );
  assert.equal(response.status, 200);
  return response;
}

test("créditos: fatura pendente não credita, pagamento confirmado credita uma vez só", async () => {
  const { db, token, org, fake, deps } = await setup();
  const { charge } = await buyWhatsAppCredits(db, org, "marketing-100", {}, deps);
  assert.equal(charge.status, "pendente");
  assert.equal(charge.amountCents, 4900);
  assert.ok(charge.invoiceUrl.includes("asaas.com"));
  assert.equal((await creditBalances(db, org, NOW)).marketing.available, 0);

  const payment = fake.payments.get(charge.asaasPaymentId)!;
  assert.equal(payment.externalReference, `plat:${charge.id}`);
  assert.equal(payment.value, 49);
  payment.status = "RECEIVED";
  payment.paymentDate = "2026-12-23";
  payment.netValue = 47.01;
  await deliver(db, token, fake, payment.id);
  await deliver(db, token, fake, payment.id); // webhook repetido
  assert.equal((await creditBalances(db, org, NOW)).marketing.available, 100);
  const [row] = await db.select().from(platformCharges).where(eq(platformCharges.id, charge.id));
  assert.equal(row.status, "pago");
  // Livro da plataforma: receita do pacote registrada uma vez, sem duplicar.
  const entries = await db.select().from(platformEntries);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, "pacote");
});

test("automação: uma fatura por competência e créditos do mês após pagar", async () => {
  const { db, token, org, fake, deps } = await setup();
  const first = await buyAutomationPlan(db, org, {}, deps);
  const second = await buyAutomationPlan(db, org, {}, deps);
  assert.equal(first.charge.id, second.charge.id);
  assert.equal(first.period, "2026-12");
  assert.equal((await creditBalances(db, org, NOW)).atendimento.available, 0);
  const payment = fake.payments.get(first.charge.asaasPaymentId)!;
  payment.status = "RECEIVED";
  payment.paymentDate = "2026-12-23";
  await deliver(db, token, fake, payment.id);
  await deliver(db, token, fake, payment.id);
  const balances = await creditBalances(db, org, NOW);
  assert.equal(balances.marketing.available, 50);
  assert.equal(balances.atendimento.available, 200);
  // Créditos da Automação não acumulam: em janeiro o saldo do mês acabou.
  assert.equal((await creditBalances(db, org, new Date("2027-01-02T15:00:00Z"))).atendimento.available, 0);
});

test("mínimo mensal: abate taxas do mês, cobra só a diferença e não duplica", async () => {
  const { db, org, fake, deps } = await setup();
  await db.insert(financialEntries).values({
    id: "fe-1", organizationId: org, chargeId: "c1", paymentId: "p1", kind: "recebimento",
    method: "pix", grossCents: 10000, processorFeeCents: 199, platformFeeCents: 100,
    netCents: 9701, occurredOn: "2026-11-10", availableOn: "2026-11-10",
    priceTableVersion: "2026-12-22", reason: "venda", rule: "pix", sourceKey: "fe-1",
    createdAt: NOW.toISOString(),
  });
  const close = await closeMonthlyMinimum(db, org, "2026-11", deps);
  assert.equal(close.platformFeesCents, 100);
  assert.equal(close.offsetCents, 100);
  assert.equal(close.dueCents, 2890);
  assert.equal(close.charge?.amountCents, 2890);
  const again = await closeMonthlyMinimum(db, org, "2026-11", deps);
  assert.equal(again.charge?.id, close.charge?.id);
  assert.equal((await listPlatformCharges(db, org)).length, 1);
  assert.equal(fake.payments.size, 1);
});

test("mínimo mensal: coberto pelas vendas, 30 dias grátis e conta pausada não cobram", async () => {
  const covered = await setup();
  await covered.db.insert(financialEntries).values({
    id: "fe-2", organizationId: covered.org, chargeId: "c1", paymentId: "p1", kind: "recebimento",
    method: "pix", grossCents: 500000, processorFeeCents: 199, platformFeeCents: 5000,
    netCents: 494801, occurredOn: "2026-11-10", availableOn: "2026-11-10",
    priceTableVersion: "2026-12-22", reason: "venda", rule: "pix", sourceKey: "fe-2",
    createdAt: NOW.toISOString(),
  });
  const close = await closeMonthlyMinimum(covered.db, covered.org, "2026-11", covered.deps);
  assert.equal(close.skipped, "coberto");
  assert.equal(close.charge, null);

  const fresh = await setup("2026-11-20T12:00:00Z");
  assert.equal((await closeMonthlyMinimum(fresh.db, fresh.org, "2026-11", fresh.deps)).skipped, "gratis");

  const paused = await setup();
  await paused.db.insert(subscriptions).values({
    id: "sub-pausada", organizationId: paused.org, planCode: "integrado", status: "cancelada",
    trialEndsOn: "2026-01-01", periodEndsOn: "2026-02-01",
  });
  assert.equal((await closeMonthlyMinimum(paused.db, paused.org, "2026-11", paused.deps)).skipped, "pausada");
});

test("vencimento não libera crédito, avisa o lojista e permite pagar depois", async () => {
  const { db, token, org, fake, deps } = await setup();
  const { charge } = await buyWhatsAppCredits(db, org, "utilidade-100", {}, deps);
  const payment = fake.payments.get(charge.asaasPaymentId)!;
  payment.status = "OVERDUE";
  await deliver(db, token, fake, payment.id, "PAYMENT_OVERDUE");
  assert.equal((await creditBalances(db, org, NOW)).utilidade.available, 0);
  const [row] = await db.select().from(platformCharges).where(eq(platformCharges.id, charge.id));
  assert.equal(row.status, "vencido");
  assert.equal((await db.select().from(outboxEvents)).filter((e) => e.topic === "plataforma.cobranca.venceu").length, 1);

  payment.status = "RECEIVED";
  payment.paymentDate = "2026-12-23";
  await deliver(db, token, fake, payment.id);
  assert.equal((await creditBalances(db, org, NOW)).utilidade.available, 100);
});

test("templates Meta preparados passam na validação local", () => {
  const problems = validateMetaTemplates();
  for (const [name, list] of Object.entries(problems)) assert.deepEqual(list, [], name);
});
