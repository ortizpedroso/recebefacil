import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { deleteCatalogItem } from "./catalog-delete";
import { cents } from "./money";
import { catalogItems, clients, saleItems, sales } from "./schema";
import { addOrganization, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

const base = { kind: "produto" as const, name: "Kit", description: "", category: "", sku: "", priceCents: cents(9_900) };

test("excluir produto sem venda apaga; com venda arquiva e preserva histórico", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-delete");
  const semVenda = await insertCatalog(db, org, base);
  assert.equal((await deleteCatalogItem(db, org, semVenda)).outcome, "deleted");
  assert.equal((await db.select().from(catalogItems).where(eq(catalogItems.id, semVenda))).length, 0);

  const comVenda = await insertCatalog(db, org, { ...base, name: "Vendido" });
  await db.insert(clients).values({ id: "cliente-1", organizationId: org, kind: "pf", name: "Cliente", document: "", email: "", phone: "", whatsapp: "", zip: "", state: "", city: "", district: "", street: "", number: "", complement: "", notes: "", active: true, createdAt: new Date().toISOString() });
  await db.insert(sales).values({ id: "sale-1", organizationId: org, code: "V-1", clientId: "cliente-1", soldOn: "2026-12-25", discountCents: 0, totalCents: 9_900, notes: "", mode: "avista", status: "paga", createdAt: new Date().toISOString() });
  await db.insert(saleItems).values({ id: "item-1", organizationId: org, saleId: "sale-1", catalogItemId: comVenda, description: "Vendido", kind: "produto", quantity: 1, unitCents: 9_900, totalCents: 9_900 });
  assert.equal((await deleteCatalogItem(db, org, comVenda)).outcome, "archived");
  const [row] = await db.select().from(catalogItems).where(eq(catalogItems.id, comVenda));
  assert.equal(row.active, false);
  assert.equal((await db.select().from(saleItems).where(eq(saleItems.catalogItemId, comVenda))).length, 1);
  assert.equal((await deleteCatalogItem(db, org, "inexistente")).outcome, "missing");
});
