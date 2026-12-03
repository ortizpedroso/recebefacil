import assert from "node:assert/strict";
import test from "node:test";
import { and, eq, ne } from "drizzle-orm";
import { createLead } from "./lead";
import { DEMO_READ_ONLY, PUBLIC_DEMO_KEY } from "./onboarding";
import { submitBuyerForm } from "./pay-buyer";
import { isRealEstate } from "./pay-page";
import { catalogItems, clients, leads } from "./schema";
import { ensureOrganization } from "./tenant";
import { testDatabase } from "./test-support";

test("o link de um produto da demonstração não grava comprador nem interessado", async () => {
  const db = await testDatabase();
  const demo = await ensureOrganization(db, PUBLIC_DEMO_KEY, "Visitante");
  assert.ok(demo);
  const products = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, demo.id), eq(catalogItems.active, true), ne(catalogItems.kind, "mensalidade")));
  const product = products.find((item) => !isRealEstate(item.category))!;
  const before = (await db.select().from(clients).where(eq(clients.organizationId, demo.id))).length;

  const buyer = await submitBuyerForm(db, { nome: "Pessoa Real", whatsapp: "(11) 98877-1020", document: "390.533.447-05", catalogItemId: product.id }, { ip: "203.0.113.7" });
  assert.deepEqual(buyer, { ok: false, error: DEMO_READ_ONLY });
  const lead = await createLead(db, { nome: "Pessoa Real", whatsapp: "(11) 98877-1020", mensagem: "Quero", organizationId: demo.id, catalogItemId: product.id }, { ip: "203.0.113.8" });
  assert.deepEqual(lead, { ok: false, error: DEMO_READ_ONLY });

  assert.equal((await db.select().from(clients).where(eq(clients.organizationId, demo.id))).length, before, "nenhum cliente novo na demonstração");
  assert.equal((await db.select().from(leads).where(eq(leads.organizationId, demo.id))).length, 0);
});
