import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { cents } from "./money";
import { loadProductPage } from "./pay-page";
import { catalogItems } from "./schema";
import { signToken } from "./secret";
import { addOrganization, testDatabase } from "./test-support";
import { insertCatalog, updateCatalog } from "./tenant";

test("cadastro fatia 1 guarda formato, âncora, garantia e obrigado e expõe no checkout sem vazar entrega", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-fatia1");
  const id = await insertCatalog(db, org, {
    kind: "servico", name: "Curso", description: "Digital", category: "", sku: "CUR-1",
    priceCents: cents(19_700), format: "digital", anchorPriceCents: 29_700, guaranteeDays: 15,
    digitalDeliveryUrl: "https://exemplo.com/acesso", thankYouText: "Obrigado!", thankYouUrl: "https://exemplo.com/obrigado",
  });
  const page = await loadProductPage(db, signToken(`produto:${id}`));
  assert.equal(page?.product.format, "digital");
  assert.equal(page?.product.anchorPriceCents, 29_700);
  assert.equal(page?.product.guaranteeDays, 15);
  assert.equal(JSON.stringify(page).includes("exemplo.com"), false);
  const base = { kind: "servico" as const, name: "Curso", description: "", category: "", sku: "", priceCents: cents(19_700) };
  await assert.rejects(() => updateCatalog(db, org, id, { ...base, anchorPriceCents: 10_000 }), /referência/);
  await assert.rejects(() => updateCatalog(db, org, id, { ...base, guaranteeDays: 999 }), /garantia/);
  await assert.rejects(() => updateCatalog(db, org, id, { ...base, format: "outro" }), /tipo/);
  await assert.rejects(() => updateCatalog(db, org, id, { ...base, thankYouUrl: "javascript:alert(1)" }), /https/);
  const [row] = await db.select().from(catalogItems).where(eq(catalogItems.id, id));
  assert.equal(row.thankYouText, "Obrigado!");
});
