import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { DomainError } from "./errors";
import { createCharge, createSale } from "./ledger";
import { cents } from "./money";
import { homeKpis } from "./receivables";
import { charges, clients, sales } from "./schema";
import { seedOrganization } from "./tenant";
import { addClient, addOrganization, saleInput, testDatabase } from "./test-support";

// Fundação de confiança (spec v2): clique duplo, F5 e retry não duplicam venda nem cobrança.
test("replay da mesma venda devolve o mesmo id e não duplica cliente nem cobrança", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-idem-venda");
  const input = saleInput("", { mode: "avista", installmentCount: 1 });
  const newClient = {
    kind: "pf" as const,
    name: "Ana Souza",
    document: "",
    email: "",
    phone: "(11) 98877-1020",
    whatsapp: "(11) 98877-1020",
    zip: "",
    state: "",
    city: "",
    district: "",
    street: "",
    number: "",
    complement: "",
    notes: "",
  };
  const first = await createSale(db, org, input, newClient, "chave-venda-1");
  const replay = await createSale(db, org, input, newClient, "chave-venda-1");
  assert.equal(replay, first);
  assert.equal((await db.select().from(sales).where(eq(sales.organizationId, org))).length, 1);
  assert.equal((await db.select().from(clients).where(eq(clients.organizationId, org))).length, 1);
  assert.equal((await db.select().from(charges).where(eq(charges.organizationId, org))).length, 1);
});

test("mesma chave com outro conteúdo é recusada, sem criar nada", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-idem-conflito");
  const client = await addClient(db, org, "Beto Lima");
  const charge = { clientId: client, amountCents: cents(10_000), dueOn: "2026-12-28", method: "Pix", idempotencyKey: "chave-cobranca-1" };
  const first = await createCharge(db, org, charge);
  assert.equal(await createCharge(db, org, charge), first, "replay devolve a mesma cobrança");
  await assert.rejects(() => createCharge(db, org, { ...charge, amountCents: cents(20_000) }), DomainError);
  assert.equal((await db.select().from(charges).where(eq(charges.organizationId, org))).length, 1);
});

test("demo nasce positiva: recebido no mês, um atraso pequeno e recente", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-demo-positiva");
  await seedOrganization(db, org, "2026-12-21");
  const kpis = await homeKpis(db, org, "2026-12-21");
  assert.ok(kpis.received.cents > 0, "recebido no mês maior que zero");
  assert.equal(kpis.late.count, 1, "um único atraso");
  assert.equal(kpis.late.cents, 18_000, "atraso pequeno, não dezenas de milhares");
});
