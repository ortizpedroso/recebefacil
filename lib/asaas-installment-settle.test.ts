// Cartão parcelado no webhook do Asaas: o Asaas tem UMA cobrança (value = total, installmentCount = N) e a venda local tem N cobranças.
// A confirmação liquida as N de uma vez, o estoque baixa uma vez e webhook repetido não duplica nada.
process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { and, eq } from "drizzle-orm";
import { startCheckout } from "./asaas-checkout";
import { reconcileAsaas } from "./asaas-settle";
import { handleAsaasWebhook } from "./asaas-webhook";
import type { DB } from "./db";
import { createSale } from "./ledger";
import { cents } from "./money";
import { catalogItems, charges, payments, sales, stockMoves } from "./schema";
import { configurePlatform, fakeAsaas, integratedCharge, type FakeAsaas } from "./test-asaas";
import { saleInput, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

const NOW = new Date("2026-11-17T15:00:00Z");
const TODAY = "2026-11-17";

let shared: ReturnType<typeof testDatabase> | undefined;
let configured: Promise<string> | undefined;
async function database() {
  shared ??= testDatabase();
  const db = await shared;
  configured ??= configurePlatform(db);
  return { db, token: await configured };
}

let eventSequence = 0;
async function webhook(db: DB, token: string, fake: FakeAsaas, event: string, paymentId: string, eventId = `evt_parcelado_${(eventSequence += 1)}`) {
  const body = { id: eventId, event, payment: { id: paymentId } };
  const request = new Request("http://localhost/api/webhooks/asaas", { method: "POST", headers: { "content-type": "application/json", "asaas-access-token": token }, body: JSON.stringify(body) });
  const response = await handleAsaasWebhook(request, { db, fetch: fake.fetch, now: NOW });
  return { status: response.status, body: (await response.json()) as { status: string }, eventId };
}

// O Asaas de mentira só entende `value`: a compra parcelada manda totalValue, e o invólucro traduz para a 1ª parcela, como a API real faz na criação.
function installmentAwareFetch(fake: FakeAsaas): typeof fetch {
  return (async (input: URL | string | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if ((init?.method ?? "GET").toUpperCase() === "POST" && url.pathname.replace(/^\/v3/, "") === "/payments" && init?.body) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const count = Number(body.installmentCount ?? 1);
      if (body.value === undefined && count > 1) return fake.fetch(input, { ...init, body: JSON.stringify({ ...body, value: Number(body.totalValue) / count }) });
    }
    return fake.fetch(input, init);
  }) as typeof fetch;
}

// Venda de link de R$ total em `count` cobranças (cartão), com um produto de estoque 5. A cobrança do Asaas nasce pelo checkout real.
async function cardSale(db: DB, id: string, count: number, totalCents = 12_000) {
  const { org, client } = await integratedCharge(db, id, { dueOn: TODAY });
  const productId = await insertCatalog(db, org, { kind: "produto", name: "Kit Skincare Completo", description: "Rotina completa", category: "cosméticos", sku: "", priceCents: cents(totalCents), stockQuantity: 5 });
  const saleId = await createSale(
    db,
    org,
    saleInput(client, {
      soldOn: TODAY,
      mode: count === 1 ? "avista" : "parcelado",
      installmentCount: count,
      firstDue: TODAY,
      periodicity: "mensal",
      method: "Cartão",
      source: "link",
      items: [{ catalogItemId: productId, description: "Kit Skincare Completo", kind: "produto", quantity: 1, unitCents: cents(totalCents) }],
    }),
  );
  const list = (await db.select().from(charges).where(eq(charges.saleId, saleId))).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  assert.equal(list.length, count);
  const fake = fakeAsaas();
  await startCheckout(db, { chargeId: list[0].id, method: "cartao" }, { fetch: installmentAwareFetch(fake), now: NOW });
  const paymentId = (await db.select().from(charges).where(eq(charges.id, list[0].id)))[0].asaasPaymentId ?? "";
  assert.ok(paymentId, "a 1ª cobrança ganhou a cobrança do Asaas");
  return { org, saleId, productId, list, fake, paymentId };
}

const chargesOf = async (db: DB, saleId: string) => (await db.select().from(charges).where(eq(charges.saleId, saleId))).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
const paymentsOfSale = async (db: DB, saleId: string) => {
  const ids = (await chargesOf(db, saleId)).map((row) => row.id);
  return (await db.select().from(payments)).filter((row) => ids.includes(row.chargeId)).sort((a, b) => a.chargeId.localeCompare(b.chargeId));
};
const stockOf = async (db: DB, productId: string) => (await db.select().from(catalogItems).where(eq(catalogItems.id, productId)))[0].stockQuantity;
const movesOf = (db: DB, saleId: string) => db.select().from(stockMoves).where(eq(stockMoves.saleId, saleId));
const saleOf = async (db: DB, saleId: string) => (await db.select().from(sales).where(eq(sales.id, saleId)))[0];

// O Asaas confirma o cartão: a cobrança única passa a valer o total da compra, com o número de parcelas.
function confirmCard(fake: FakeAsaas, paymentId: string, totalReais: number, count: number, installmentValueReais?: number) {
  const remote = fake.payments.get(paymentId)!;
  remote.value = totalReais;
  remote.installmentCount = count;
  remote.installmentValue = installmentValueReais;
  fake.settle(paymentId, "CONFIRMED", TODAY);
}

test("cartão 3x confirmado liquida as 3 cobranças (R$ 120), a venda fica paga e o estoque baixa uma vez; webhook repetido não duplica", async () => {
  const { db, token } = await database();
  const { saleId, productId, list, fake, paymentId } = await cardSale(db, "org-parcelado-3x", 3);
  assert.deepEqual(list.map((row) => row.amountCents), [4_000, 4_000, 4_000]);
  assert.equal(await stockOf(db, productId), 5, "pré-condição: nada baixado antes do pagamento");
  confirmCard(fake, paymentId, 120, 3);

  const first = await webhook(db, token, fake, "PAYMENT_CONFIRMED", paymentId);
  assert.deepEqual([first.status, first.body.status], [200, "ok"]);
  const after = await chargesOf(db, saleId);
  assert.deepEqual(after.map((row) => [row.status, row.paidCents]), [["paga", 4_000], ["paga", 4_000], ["paga", 4_000]]);
  const received = await paymentsOfSale(db, saleId);
  assert.equal(received.length, 3, "um recebimento por parcela");
  assert.equal(received.reduce((sum, row) => sum + row.amountCents, 0), 12_000, "soma R$ 120,00");
  assert.ok(received.every((row) => row.feeCents === 0 && row.method === "Cartão" && row.note === "Pago pelo Asaas"), "sem taxa inventada com o excedente");
  assert.deepEqual(received.map((row) => row.idempotencyKey).sort(), [1, 2, 3].map((number) => `asaas:${paymentId}:${number}`));
  assert.equal((await saleOf(db, saleId)).status, "paga");
  assert.equal(await stockOf(db, productId), 4, "estoque baixou uma unidade");
  assert.equal((await movesOf(db, saleId)).length, 1, "uma única baixa");

  // Mesmo evento de novo, e um evento novo (RECEIVED) da mesma cobrança: nada muda.
  const again = await webhook(db, token, fake, "PAYMENT_CONFIRMED", paymentId, first.eventId);
  assert.deepEqual(again.body, { status: "duplicado" });
  const later = await webhook(db, token, fake, "PAYMENT_RECEIVED", paymentId);
  assert.deepEqual([later.status, later.body.status], [200, "ok"]);
  assert.equal((await paymentsOfSale(db, saleId)).length, 3, "continua com 3 recebimentos");
  assert.deepEqual((await chargesOf(db, saleId)).map((row) => row.paidCents), [4_000, 4_000, 4_000]);
  assert.equal(await stockOf(db, productId), 4);
  assert.equal((await movesOf(db, saleId)).length, 1);
});

test("com installmentValue e total que não divide certo (R$ 100 em 3x), as 3 parcelas quitam sem sobrar centavo", async () => {
  const { db, token } = await database();
  const { saleId, list, fake, paymentId } = await cardSale(db, "org-parcelado-centavos", 3, 10_000);
  assert.deepEqual(list.map((row) => row.amountCents), [3_334, 3_333, 3_333]);
  confirmCard(fake, paymentId, 100, 3, 33.33);
  await webhook(db, token, fake, "PAYMENT_CONFIRMED", paymentId);
  assert.deepEqual((await chargesOf(db, saleId)).map((row) => [row.status, row.paidCents]), [["paga", 3_334], ["paga", 3_333], ["paga", 3_333]]);
  assert.equal((await saleOf(db, saleId)).status, "paga");
  assert.equal((await paymentsOfSale(db, saleId)).length, 3);
});

test("webhook repetido depois de uma parcela já recebida por outro meio só completa o que falta", async () => {
  const { db, token } = await database();
  const { saleId, list, fake, paymentId } = await cardSale(db, "org-parcelado-parcial", 3);
  await db.update(charges).set({ paidCents: 4_000, status: "paga" }).where(eq(charges.id, list[1].id));
  confirmCard(fake, paymentId, 120, 3);
  await webhook(db, token, fake, "PAYMENT_CONFIRMED", paymentId);
  assert.deepEqual((await chargesOf(db, saleId)).map((row) => row.paidCents), [4_000, 4_000, 4_000], "a parcela 2 não recebeu em dobro");
  assert.equal((await paymentsOfSale(db, saleId)).length, 2, "só as parcelas 1 e 3 ganharam recebimento");
});

test("a reconciliação (webhook perdido) também liquida as N parcelas", async () => {
  const { db } = await database();
  const { saleId, org, list, fake, paymentId } = await cardSale(db, "org-parcelado-reconcilia", 3);
  confirmCard(fake, paymentId, 120, 3);
  await db.update(charges).set({ asaasSyncedAt: new Date(NOW.getTime() - 2 * 3_600_000).toISOString() }).where(eq(charges.id, list[0].id));
  const report = await reconcileAsaas(db, NOW, { fetch: fake.fetch, organizationId: org });
  assert.equal(report.settled, 1);
  assert.deepEqual((await chargesOf(db, saleId)).map((row) => row.status), ["paga", "paga", "paga"]);
  assert.equal((await movesOf(db, saleId)).length, 1);
});

test("à vista segue igual: installmentCount 1 ou nulo liquida só a cobrança 1, com a chave asaas:{id}", async (t) => {
  for (const count of [null, 1] as const) {
    await t.test(`installmentCount ${count}`, async () => {
      const { db, token } = await database();
      const { saleId, fake, paymentId } = await cardSale(db, `org-avista-${count}`, 1);
      fake.settle(paymentId, "CONFIRMED", TODAY);
      if (count !== null) fake.payments.get(paymentId)!.installmentCount = count;
      await webhook(db, token, fake, "PAYMENT_CONFIRMED", paymentId);
      const [only] = await chargesOf(db, saleId);
      assert.deepEqual([only.status, only.paidCents], ["paga", 12_000]);
      const received = await paymentsOfSale(db, saleId);
      assert.equal(received.length, 1);
      assert.equal(received[0].idempotencyKey, `asaas:${paymentId}`);
    });
  }

  await t.test("venda de 3 cobranças com installmentCount 1: só a cobrança 1 é liquidada, como antes", async () => {
    const { db, token } = await database();
    const { saleId, fake, paymentId } = await cardSale(db, "org-avista-so-a-1", 3);
    fake.payments.get(paymentId)!.installmentCount = 1;
    fake.settle(paymentId, "CONFIRMED", TODAY);
    await webhook(db, token, fake, "PAYMENT_CONFIRMED", paymentId);
    assert.deepEqual((await chargesOf(db, saleId)).map((row) => row.paidCents), [4_000, 0, 0]);
    assert.equal((await paymentsOfSale(db, saleId))[0].idempotencyKey, `asaas:${paymentId}`);
  });
});

test("estorno do cartão 3x desfaz as 3 parcelas, cancela a venda do link e devolve o estoque uma vez", async () => {
  const { db, token } = await database();
  const { saleId, productId, fake, paymentId } = await cardSale(db, "org-parcelado-estorno", 3);
  confirmCard(fake, paymentId, 120, 3);
  await webhook(db, token, fake, "PAYMENT_CONFIRMED", paymentId);
  assert.equal(await stockOf(db, productId), 4);

  fake.setStatus(paymentId, "REFUNDED");
  await webhook(db, token, fake, "PAYMENT_REFUNDED", paymentId);
  assert.deepEqual((await chargesOf(db, saleId)).map((row) => row.paidCents), [0, 0, 0]);
  assert.ok((await paymentsOfSale(db, saleId)).every((row) => row.reversedAt), "os 3 recebimentos ficaram desfeitos");
  assert.equal((await saleOf(db, saleId)).status, "cancelada");
  assert.equal(await stockOf(db, productId), 5, "estoque voltou");
});
