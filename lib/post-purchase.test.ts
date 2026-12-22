import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { CART_RECOVERY_OFFSETS_MS, scheduleCartRecovery, processCartRecovery, applyOptOut, optOutToken } from "./cart-recovery";
import { cents } from "./money";
import { outboxEvents, charges, clients, memberContents, sales } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";
import { createSale, registerPayment } from "./ledger";
import { acceptPostPurchase, memberContentsForSale, postPurchaseOffer } from "./post-purchase";

test("upsell só após pagamento, aceite cria venda filha e não repete; membros liberam", async () => {
  const db = await testDatabase(); const org = await addOrganization(db, "org-f3"); const client = await addClient(db, org, "Ana");
  const up = await insertCatalog(db, org, { kind: "produto", name: "Extra", description: "", category: "", sku: "", priceCents: cents(5000) });
  const main = await insertCatalog(db, org, { kind: "produto", name: "Curso", description: "", category: "", sku: "", priceCents: cents(10000), format: "digital", upsellItemId: up });
  await db.insert(memberContents).values({ id: "mc1", organizationId: org, catalogItemId: main, title: "Módulo 1", url: "https://exemplo.com/aula", text: "", sortOrder: 0, active: true, createdAt: "2026-12-22T00:00:00.000Z" });
  const saleId = await createSale(db, org, { clientId: client, soldOn: "2026-12-22", discountCents: cents(0), notes: "", mode: "avista", entryCents: cents(0), installmentCount: 1, firstDue: "2026-12-22", periodicity: "mensal", method: "Pix", makeContract: false, source: "link", items: [{ catalogItemId: main, description: "Curso", kind: "produto", quantity: 1, unitCents: cents(10000) }] } as Parameters<typeof createSale>[2]);
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  assert.equal(await postPurchaseOffer(db, charge.id, "upsell"), null);
  await registerPayment(db, org, { chargeId: charge.id, amountCents: cents(10000), paidOn: "2026-12-22", method: "Pix", note: "" });
  assert.equal((await postPurchaseOffer(db, charge.id, "upsell"))?.priceCents, 5000);
  const accepted = await acceptPostPurchase(db, charge.id, "upsell", new Date("2026-12-22T12:00:00Z"));
  assert.ok(accepted.chargeToken);
  const children = await db.select().from(sales).where(eq(sales.parentSaleId, saleId));
  assert.equal(children.length, 1);
  assert.equal(await postPurchaseOffer(db, charge.id, "upsell"), null);
  assert.equal((await memberContentsForSale(db, org, saleId))[0].contents[0].title, "Módulo 1");
});

test("recuperação agenda 30min/3h/24h/72h, para ao pagar e opt-out funciona", async () => {
  assert.deepEqual(CART_RECOVERY_OFFSETS_MS, [1800000, 10800000, 86400000, 259200000]);
  const db = await testDatabase(); const org = await addOrganization(db, "org-rec"); const client = await addClient(db, org, "Bia");
  await db.update(clients).set({ email: "bia@exemplo.com" }).where(eq(clients.id, client));
  const saleId = await createSale(db, org, { clientId: client, soldOn: "2026-12-22", discountCents: cents(0), notes: "", mode: "avista", entryCents: cents(0), installmentCount: 1, firstDue: "2026-12-22", periodicity: "mensal", method: "Pix", makeContract: false, source: "link", items: [{ description: "Item", kind: "produto", quantity: 1, unitCents: cents(1000) }] } as Parameters<typeof createSale>[2]);
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  const now = new Date("2026-12-22T12:00:00Z");
  await scheduleCartRecovery(db, { organizationId: org, chargeId: charge.id, saleId, now });
  assert.equal((await db.select().from(outboxEvents)).length, 6); // 4 e-mails + 2 WhatsApp
  await registerPayment(db, org, { chargeId: charge.id, amountCents: cents(1000), paidOn: "2026-12-22", method: "Pix", note: "" });
  let sent = 0;
  await processCartRecovery(db, { now: new Date(now.getTime() + 73 * 3600_000), origin: "https://loja.exemplo.com", mail: { send: async () => { sent += 1; } } as never });
  assert.equal(sent, 0);
  assert.equal(await applyOptOut(db, optOutToken(client)), true);
  const [row] = await db.select().from(clients).where(eq(clients.id, client));
  assert.equal(row.optOutReminders, true);
});
