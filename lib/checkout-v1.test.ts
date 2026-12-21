process.env.RECEBEFACIL_SECRET = "segredo-de-teste-checkout-v1-com-mais-de-32";

import assert from "node:assert/strict";
import test from "node:test";
import { and, eq } from "drizzle-orm";
import { payMethodsFor } from "./asaas-checkout";
import { registerPayment } from "./ledger";
import { cents } from "./money";
import { submitBuyerForm } from "./pay-buyer";
import { loadPayPage, loadProductPage } from "./pay-page";
import { catalogItems, charges, clients, saleItems, sales } from "./schema";
import { signToken } from "./secret";
import { addOrganization, testDatabase } from "./test-support";
import { insertCatalog, updateCatalog } from "./tenant";

async function setup() {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-checkout");
  const bump = await insertCatalog(db, org, {
    kind: "produto", name: "Apostila extra", description: "PDF de exercícios", category: "", sku: "",
    priceCents: cents(2_000), digitalDeliveryUrl: "https://exemplo.com/apostila.pdf",
  });
  const product = await insertCatalog(db, org, {
    kind: "servico", name: "Curso completo", description: "Acesso imediato", category: "", sku: "",
    priceCents: cents(29_700), maxInstallments: 12, bumpItemId: bump,
    digitalDeliveryUrl: "https://exemplo.com/curso", digitalDeliveryText: "Use o e-mail da compra.",
  });
  return { db, org, bump, product };
}

const buyer = { nome: "Maria Silva", email: "Maria@Exemplo.com", whatsapp: "(11) 98877-1020", document: "390.533.447-05" };

test("checkout v1 oferece Pix, boleto e cartão também no link de produto", () => {
  assert.deepEqual([...payMethodsFor(true)], ["pix", "boleto", "cartao"]);
});

test("página do produto expõe o bump configurado sem expor o link de entrega", async () => {
  const { db, product } = await setup();
  const page = await loadProductPage(db, signToken(`produto:${product}`));
  assert.equal(page?.bump?.name, "Apostila extra");
  assert.equal(page?.bump?.priceCents, 2_000);
  assert.equal(page?.product.hasDigitalDelivery, true);
  assert.equal(JSON.stringify(page).includes("exemplo.com/curso"), false);
});

test("compra com bump vira um pedido só, com e-mail do comprador e total somado", async () => {
  const { db, org, product } = await setup();
  const result = await submitBuyerForm(db, { ...buyer, catalogItemId: product, bump: true }, { ip: "203.0.113.10" });
  assert.equal(result.ok, true);
  const [sale] = await db.select().from(sales).where(eq(sales.organizationId, org));
  assert.equal(sale.totalCents, 31_700);
  assert.equal(sale.source, "link");
  const items = await db.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
  assert.equal(items.length, 2);
  const [client] = await db.select().from(clients).where(eq(clients.organizationId, org));
  assert.equal(client.email, "maria@exemplo.com");
});

test("sem marcar o bump, o total é só o produto; bump não configurado é recusado", async () => {
  const { db, org, product } = await setup();
  const plain = await insertCatalog(db, org, { kind: "produto", name: "Simples", description: "", category: "", sku: "", priceCents: cents(5_000) });
  assert.equal((await submitBuyerForm(db, { ...buyer, catalogItemId: plain, bump: true }, { ip: "203.0.113.11" })).ok, false);
  const result = await submitBuyerForm(db, { ...buyer, catalogItemId: product }, { ip: "203.0.113.12" });
  assert.equal(result.ok, true);
  const [sale] = await db.select().from(sales).where(eq(sales.organizationId, org));
  assert.equal(sale.totalCents, 29_700);
});

test("entrega digital só aparece depois do pagamento confirmado", async () => {
  const { db, org, product } = await setup();
  const result = await submitBuyerForm(db, { ...buyer, catalogItemId: product, bump: true }, { ip: "203.0.113.13" });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const open = await loadPayPage(db, result.chargeToken);
  assert.deepEqual(open?.delivery, []);
  const [charge] = await db.select().from(charges).where(and(eq(charges.organizationId, org), eq(charges.number, 1)));
  await registerPayment(db, org, { chargeId: charge.id, amountCents: cents(charge.amountCents), paidOn: charge.dueOn, method: "Pix", note: "" });
  const paid = await loadPayPage(db, result.chargeToken);
  assert.equal(paid?.state, "paid");
  assert.deepEqual(paid?.delivery.map((item) => item.url).sort(), ["https://exemplo.com/apostila.pdf", "https://exemplo.com/curso"]);
});

test("bump de outra empresa, dele mesmo ou link de entrega inválido não salva", async () => {
  const { db, org, product } = await setup();
  const other = await addOrganization(db, "org-outra");
  const foreign = await insertCatalog(db, other, { kind: "produto", name: "Alheio", description: "", category: "", sku: "", priceCents: cents(1_000) });
  const base = { kind: "servico" as const, name: "Curso completo", description: "", category: "", sku: "", priceCents: cents(29_700) };
  await assert.rejects(() => updateCatalog(db, org, product, { ...base, bumpItemId: foreign }), /item extra/);
  await assert.rejects(() => updateCatalog(db, org, product, { ...base, bumpItemId: product }), /próprio produto/);
  await assert.rejects(() => updateCatalog(db, org, product, { ...base, digitalDeliveryUrl: "javascript:alert(1)" }), /https/);
  const [row] = await db.select().from(catalogItems).where(eq(catalogItems.id, product));
  assert.notEqual(row.bumpItemId, foreign);
});
