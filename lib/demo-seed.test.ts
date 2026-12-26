import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { seedDemoCatalog, DEMO_PRODUCTS } from "./demo-seed";
import { affiliateCommissions, affiliateLinks, catalogImages, catalogItems, memberContents, sales } from "./schema";
import { testDatabase } from "./test-support";

// JPEG mínimo válido pela assinatura (SOI + EOI) para não depender de rede.
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);

test("demo: 30 produtos, 3 downloads, vitrine/afiliado e compras com e sem afiliado, idempotente", async () => {
  const db = await testDatabase();
  const deps = { fetchImage: async () => jpeg, origin: "https://exemplo.com", today: "2026-12-26" };
  const first = await seedDemoCatalog(db, deps);
  assert.equal(first.products, 30);
  assert.equal(DEMO_PRODUCTS.length, 30);
  assert.equal(first.downloads, 3);
  assert.equal(first.images, 30);
  assert.ok(first.showcase >= 15);
  assert.equal(first.affiliateLinks, first.showcase);
  assert.equal(first.simulations.length, 2);
  assert.equal(first.simulations[0].commissionCents, 0);
  assert.ok(first.simulations[1].commissionCents > 0);
  assert.ok(first.simulations[1].merchantNetCents > 0);

  const items = await db.select().from(catalogItems).where(eq(catalogItems.organizationId, first.merchant.organizationId));
  assert.equal(items.length, 30);
  assert.equal(items.filter((i) => i.showcaseEnabled).length, first.showcase);
  assert.equal((await db.select().from(catalogImages)).length, 30);
  assert.equal((await db.select().from(memberContents)).length, 3);
  assert.equal((await db.select().from(affiliateLinks)).length, first.showcase);
  assert.equal((await db.select().from(affiliateCommissions)).length, 1);
  const salesBefore = (await db.select().from(sales)).length;
  assert.equal(salesBefore, 2);

  const second = await seedDemoCatalog(db, deps);
  assert.equal(second.simulations.every((s) => s.alreadyExisted), true);
  assert.equal((await db.select().from(catalogItems).where(eq(catalogItems.organizationId, first.merchant.organizationId))).length, 30);
  assert.equal((await db.select().from(sales)).length, salesBefore);
  assert.equal((await db.select().from(affiliateCommissions)).length, 1);
});
