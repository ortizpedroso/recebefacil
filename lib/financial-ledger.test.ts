import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { availableOnFor, isProcessorReceipt, listFinancialEntries, receivablesForecast } from "./financial-ledger";
import { createSale, registerPayment, reverseCharge } from "./ledger";
import { cents } from "./money";
import { charges } from "./schema";
import { addClient, addOrganization, saleInput, testDatabase } from "./test-support";

test("data de liberação explícita por meio, só quando passa pelo processador", () => {
  assert.equal(availableOnFor("Pix", "2026-12-20", true), "2026-12-20");
  assert.equal(availableOnFor("Boleto", "2026-12-20", true), "2026-12-21");
  assert.equal(availableOnFor("Cartão", "2026-12-20", true), "2027-01-21");
  assert.equal(availableOnFor("Cartão", "2026-12-20", false), "2026-12-20");
  assert.equal(isProcessorReceipt("asaas:pay_1"), true);
  assert.equal(isProcessorReceipt("asaas:pay_1:dinheiro"), false);
  assert.equal(isProcessorReceipt(null), false);
});

test("recebimento pelo processador lança bruto, taxas, líquido e data; estorno é lançamento reverso", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-ledger");
  const client = await addClient(db, org, "Ana Souza");
  const saleId = await createSale(db, org, saleInput(client, {
    mode: "avista",
    soldOn: "2026-12-20",
    firstDue: "2026-12-20",
    items: [{ catalogItemId: null, description: "Curso", kind: "servico", quantity: 1, unitCents: cents(29_700) }],
  }));
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  await registerPayment(db, org, {
    chargeId: charge.id,
    amountCents: cents(29_700),
    paidOn: "2026-12-20",
    method: "Cartão",
    note: "Pago pelo Asaas",
    idempotencyKey: "asaas:pay_297",
  });
  // Repetir o mesmo recebimento não lança de novo.
  await registerPayment(db, org, {
    chargeId: charge.id,
    amountCents: cents(29_700),
    paidOn: "2026-12-20",
    method: "Cartão",
    note: "Pago pelo Asaas",
    idempotencyKey: "asaas:pay_297",
  }).catch(() => undefined);

  const entries = await listFinancialEntries(db, org);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.kind, "recebimento");
  assert.equal(entry.grossCents, 29_700);
  assert.equal(entry.netCents, 28_416);
  assert.equal(entry.grossCents - entry.processorFeeCents - entry.platformFeeCents, entry.netCents);
  assert.equal(entry.availableOn, "2027-01-21");
  assert.equal(entry.priceTableVersion, "2026-12-20");

  const forecast = await receivablesForecast(db, org, "2026-12-20");
  assert.equal(forecast.availableNowCents, 0);
  assert.equal(forecast.next30Cents, 0);
  assert.equal(forecast.next60Cents, 28_416);
  assert.deepEqual(forecast.byDate, [{ availableOn: "2027-01-21", netCents: 28_416 }]);

  await reverseCharge(db, org, charge.id);
  const after = await listFinancialEntries(db, org);
  assert.equal(after.length, 2);
  const reversal = after.find((row) => row.kind === "estorno");
  assert.ok(reversal);
  assert.equal(reversal.netCents, -28_416);
  assert.equal(reversal.reversesEntryId, entry.id);
  // Original intacto: correção é lançamento novo, nunca edição.
  assert.equal(after.find((row) => row.id === entry.id)?.netCents, 28_416);
  const settled = await receivablesForecast(db, org, "2027-02-01");
  assert.equal(settled.availableNowCents, 0);
});

test("recebimento manual não paga taxa da plataforma e fica disponível no dia", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-manual");
  const client = await addClient(db, org, "Bruno Lima");
  const saleId = await createSale(db, org, saleInput(client, {
    mode: "avista",
    soldOn: "2026-12-20",
    firstDue: "2026-12-20",
    items: [{ catalogItemId: null, description: "Pintura da casa", kind: "servico", quantity: 1, unitCents: cents(250_000) }],
  }));
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  await registerPayment(db, org, {
    chargeId: charge.id,
    amountCents: cents(250_000),
    paidOn: "2026-12-20",
    method: "Pix",
    note: "",
  });
  const [entry] = await listFinancialEntries(db, org);
  assert.equal(entry.processorFeeCents, 0);
  assert.equal(entry.platformFeeCents, 0);
  assert.equal(entry.netCents, 250_000);
  assert.equal(entry.availableOn, "2026-12-20");
  const forecast = await receivablesForecast(db, org, "2026-12-20");
  assert.equal(forecast.availableNowCents, 250_000);
});
