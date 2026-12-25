import { and, eq } from "drizzle-orm";
import type { DB } from "./db";
import { catalogBumps, catalogCoupons, catalogImages, catalogItems, catalogOffers, memberContents, memberModules, saleItems } from "./schema";

// Excluir sem apagar histórico: produto com venda é arquivado (pausado);
// sem venda, some de verdade junto da configuração dele.
export async function deleteCatalogItem(db: DB, organizationId: string, id: string) {
  const [item] = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, id)));
  if (!item) return { outcome: "missing" as const };
  const sold = await db.select({ id: saleItems.id }).from(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.catalogItemId, id))).limit(1);
  if (sold.length) {
    await db.update(catalogItems).set({ active: false }).where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, id)));
    return { outcome: "archived" as const };
  }
  await db.delete(catalogBumps).where(and(eq(catalogBumps.organizationId, organizationId), eq(catalogBumps.catalogItemId, id)));
  await db.delete(catalogBumps).where(and(eq(catalogBumps.organizationId, organizationId), eq(catalogBumps.bumpItemId, id)));
  await db.delete(catalogOffers).where(and(eq(catalogOffers.organizationId, organizationId), eq(catalogOffers.catalogItemId, id)));
  await db.delete(catalogCoupons).where(and(eq(catalogCoupons.organizationId, organizationId), eq(catalogCoupons.catalogItemId, id)));
  await db.delete(catalogImages).where(and(eq(catalogImages.organizationId, organizationId), eq(catalogImages.catalogItemId, id)));
  await db.delete(memberContents).where(and(eq(memberContents.organizationId, organizationId), eq(memberContents.catalogItemId, id)));
  await db.delete(memberModules).where(and(eq(memberModules.organizationId, organizationId), eq(memberModules.catalogItemId, id)));
  await db.delete(catalogItems).where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, id)));
  return { outcome: "deleted" as const };
}
