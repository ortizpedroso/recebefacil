process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { eq, sql } from "drizzle-orm";
import { startCheckout } from "./asaas-checkout";
import { handleAsaasWebhook } from "./asaas-webhook";
import { platformReport, shiftMonth } from "./platform-revenue";
import { charges, organizations, payments, platformEntries } from "./schema";
import { choosePlan } from "./subscription";
import { chargeRow, configurePlatform, fakeAsaas, integratedCharge, paymentEvent, webhookRequest, type FakeAsaas } from "./test-asaas";
import { addOrganization, testDatabase } from "./test-support";

const NOW = new Date("2026-11-17T15:00:00Z");

let shared: ReturnType<typeof testDatabase> | undefined;
let configured: Promise<string> | undefined;
async function database() {
  shared ??= testDatabase();
  const db = await shared;
  configured ??= configurePlatform(db);
  return { db, token: await configured };
}

let fakes = 0;
const newFake = () => fakeAsaas({ idPrefix: `r${(fakes += 1)}_` });

async function deliver(body: unknown, fake: FakeAsaas) {
  const { db, token } = await database();
  return (await handleAsaasWebhook(webhookRequest(body, token), { db, fetch: fake.fetch, now: NOW })).status;
}

async function paidCharge(id: string, fake: FakeAsaas, netValue: number) {
  const { db } = await database();
  const created = await integratedCharge(db, id);
  await startCheckout(db, { chargeId: created.chargeId, method: "pix" }, { fetch: fake.fetch, now: NOW });
  const paymentId = (await chargeRow(db, created.chargeId)).asaasPaymentId ?? "";
  const remote = fake.payments.get(paymentId);
  assert.ok(remote);
  remote.netValue = netValue;
  fake.settle(paymentId);
  return { ...created, paymentId, split: remote.split };
}

const entriesOf = async (paymentId: string) => {
  const { db } = await database();
  return db.select().from(platformEntries).where(eq(platformEntries.asaasPaymentId, paymentId));
};

test("cobrança paga anota a margem com os valores do Asaas: taxa, repasse ao lojista e o que ficou para a plataforma", async () => {
  const fake = newFake();
  const { org, paymentId, split } = await paidCharge("org-margem", fake, 98.01);
  assert.equal(await deliver(paymentEvent("PAYMENT_RECEIVED", paymentId), fake), 200);

  const [entry] = await entriesOf(paymentId);
  const repasse = Math.round((split[0]?.fixedValue ?? 0) * 100);
  assert.ok(repasse > 0, "a cobrança tem split para a carteira do lojista");
  assert.deepEqual(
    { kind: entry.kind, reversal: entry.reversal, organizationId: entry.organizationId, occurredOn: entry.occurredOn, gross: entry.grossCents, fee: entry.asaasFeeCents, merchant: entry.merchantCents, platform: entry.platformCents },
    { kind: "margem", reversal: false, organizationId: org, occurredOn: "2026-11-17", gross: 10_000, fee: 199, merchant: repasse, platform: 9801 - repasse },
  );
  assert.equal(entry.platformCents, 100, "Pix de R$ 100: fica a margem fixa de R$ 1,00");
});

test("webhook repetido ou PAYMENT_CONFIRMED depois do RECEIVED não duplica a entrada", async () => {
  const fake = newFake();
  const { paymentId } = await paidCharge("org-repetido", fake, 98.01);
  await deliver(paymentEvent("PAYMENT_CONFIRMED", paymentId), fake);
  await deliver(paymentEvent("PAYMENT_RECEIVED", paymentId), fake);
  await deliver(paymentEvent("PAYMENT_RECEIVED", paymentId), fake);
  assert.equal((await entriesOf(paymentId)).length, 1);
});

test("estorno anota a mesma entrada com os valores negativos, uma vez só", async () => {
  const fake = newFake();
  const { paymentId } = await paidCharge("org-estorno", fake, 98.01);
  await deliver(paymentEvent("PAYMENT_RECEIVED", paymentId), fake);
  fake.setStatus(paymentId, "REFUNDED");
  await deliver(paymentEvent("PAYMENT_REFUNDED", paymentId), fake);
  await deliver(paymentEvent("PAYMENT_REFUNDED", paymentId), fake);

  const rows = await entriesOf(paymentId);
  const original = rows.find((row) => !row.reversal);
  const reversal = rows.find((row) => row.reversal);
  assert.equal(rows.length, 2);
  assert.ok(original && reversal);
  assert.equal(reversal.platformCents, -original.platformCents);
  assert.equal(reversal.grossCents, -original.grossCents);
});

test("sem netValue do Asaas ou pago em dinheiro, nada é anotado e a cobrança é quitada normalmente", async () => {
  const fake = newFake();
  const { db } = await database();
  const created = await integratedCharge(db, "org-sem-liquido");
  await startCheckout(db, { chargeId: created.chargeId, method: "pix" }, { fetch: fake.fetch, now: NOW });
  const paymentId = (await chargeRow(db, created.chargeId)).asaasPaymentId ?? "";
  fake.settle(paymentId);
  assert.equal(await deliver(paymentEvent("PAYMENT_RECEIVED", paymentId), fake), 200);
  assert.equal((await entriesOf(paymentId)).length, 0);
  assert.equal((await db.select().from(payments).where(eq(payments.chargeId, created.chargeId))).length, 1, "o recebimento do lojista entrou");

  const cash = await paidCharge("org-dinheiro", fake, 100);
  fake.setStatus(cash.paymentId, "RECEIVED_IN_CASH");
  await deliver(paymentEvent("PAYMENT_RECEIVED", cash.paymentId), fake);
  assert.equal((await entriesOf(cash.paymentId)).length, 0);
});

test("se a anotação falhar, o pagamento do lojista é confirmado do mesmo jeito", async () => {
  const fake = newFake();
  const { db } = await database();
  const { chargeId, paymentId } = await paidCharge("org-falha", fake, 98.01);
  await db.execute(sql.raw("alter table platform_entries add constraint quebra_teste check (platform_cents < 0) not valid"));
  try {
    assert.equal(await deliver(paymentEvent("PAYMENT_RECEIVED", paymentId), fake), 200);
  } finally {
    await db.execute(sql.raw("alter table platform_entries drop constraint quebra_teste"));
  }
  const [charge] = await db.select().from(charges).where(eq(charges.id, chargeId));
  assert.equal(charge.paidCents, charge.amountCents, "a cobrança ficou quitada");
  assert.equal((await entriesOf(paymentId)).length, 0);
});

test("mensalidade paga entra como mensalidade, e o relatório do mês soma mensalidades, margem e o gráfico de 12 meses", async () => {
  const fake = newFake();
  const { db } = await database();
  const org = await addOrganization(db, "org-assinante");
  await db.update(organizations).set({ document: "34.567.890/0001-30", email: "loja@exemplo.com", phone: "(11) 98877-1020" }).where(eq(organizations.id, org));
  await choosePlan(db, org, "integrado", {}, { fetch: fake.fetch, now: NOW });
  const invoice = [...fake.payments.values()].find((payment) => payment.externalReference === `sub:${org}`);
  assert.ok(invoice);
  invoice.netValue = 37.91;
  fake.settle(invoice.id);
  await deliver(paymentEvent("PAYMENT_RECEIVED", invoice.id), fake);

  const [entry] = await entriesOf(invoice.id);
  assert.deepEqual({ kind: entry.kind, gross: entry.grossCents, fee: entry.asaasFeeCents, merchant: entry.merchantCents, platform: entry.platformCents }, { kind: "mensalidade", gross: 3990, fee: 199, merchant: 0, platform: 3791 });

  const report = await platformReport(db, "2026-11");
  const novembro = report.entries.filter((row) => !row.reversal);
  const margem = novembro.filter((row) => row.kind === "margem").reduce((sum, row) => sum + row.platformCents, 0);
  const estornos = report.entries.filter((row) => row.reversal).reduce((sum, row) => sum + row.platformCents, 0);
  assert.ok(report.entries.some((row) => row.asaasPaymentId === invoice.id && row.company));
  assert.equal(report.totals.mensalidades, 3791);
  assert.equal(report.totals.margem, margem + estornos);
  assert.equal(report.totals.total, report.totals.mensalidades + report.totals.margem);
  assert.equal(report.series.length, 12);
  assert.equal(report.series[11].month, "2026-11");
  assert.equal(report.series[0].month, "2025-12");
  assert.deepEqual({ mensalidades: report.series[11].mensalidades, margem: report.series[11].margem }, { mensalidades: report.totals.mensalidades, margem: report.totals.margem });
  assert.equal((await platformReport(db, "2026-10")).entries.length, 0, "outubro não tem nada");
});

test("meses andam para trás e para a frente atravessando o ano", () => {
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-11", -11), "2025-12");
});

test("netValue ou split em formato inesperado não atrapalham a leitura do pagamento", async () => {
  const { createAsaasClient } = await import("./asaas");
  const body = { object: "payment", id: "pay_x", customer: "cus_1", value: 100, billingType: "PIX", status: "RECEIVED", netValue: "98,01", split: "quebrado" };
  const fetchStub = (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  const remote = await createAsaasClient({ apiKey: "k", environment: "sandbox", fetch: fetchStub }).getPayment("pay_x");
  assert.equal(remote.valueCents, 10_000);
  assert.equal(remote.netCents, null);
  assert.equal(remote.splitCents, null);
});
