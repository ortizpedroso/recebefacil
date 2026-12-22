import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { createSale, registerPayment, reverseCharge } from "./ledger";
import { cents } from "./money";
import {
  assessRisk,
  assertCanWithdraw,
  assertCardAllowed,
  fundBalanceCents,
  fundContributionCents,
  openDispute,
  recordAnticipationFundContribution,
  retentionFor,
  submitDefense,
} from "./risk";
import { charges, organizations } from "./schema";
import { addClient, addOrganization, saleInput, testDatabase } from "./test-support";

async function orgRow(db: Awaited<ReturnType<typeof testDatabase>>, id: string, patch: Partial<typeof organizations.$inferInsert> = {}) {
  if (Object.keys(patch).length) await db.update(organizations).set(patch).where(eq(organizations.id, id));
  const [org] = await db.select().from(organizations).where(eq(organizations.id, id));
  return org;
}

async function cardSale(db: Awaited<ReturnType<typeof testDatabase>>, org: string, gross = 29_700, paidOn = "2026-12-20") {
  const client = await addClient(db, org, "Ana Souza");
  const saleId = await createSale(db, org, saleInput(client, {
    mode: "avista",
    soldOn: paidOn,
    firstDue: paidOn,
    items: [{ catalogItemId: null, description: "Curso", kind: "servico", quantity: 1, unitCents: cents(gross) }],
  }));
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  await registerPayment(db, org, {
    chargeId: charge.id,
    amountCents: cents(gross),
    paidOn,
    method: "Cartão",
    note: "Pago pelo Asaas",
    idempotencyKey: `asaas:pay_${charge.id}`,
  });
  return charge;
}

test("retenção declarada só para conta nova no cartão; estabelecido retém zero", () => {
  const nova = { createdAt: "2026-12-01T00:00:00.000Z", asaasAccountStatus: "aprovada" as const };
  const velha = { createdAt: "2026-01-01T00:00:00.000Z", asaasAccountStatus: "aprovada" as const };
  const held = retentionFor({ org: nova, method: "Cartão", netCents: 28_416, paidOn: "2026-12-20" });
  assert.equal(held?.amountCents, 2_842);
  assert.equal(held?.releaseOn, "2027-01-19");
  assert.match(held?.reason ?? "", /declarada/);
  assert.equal(retentionFor({ org: velha, method: "Cartão", netCents: 28_416, paidOn: "2026-12-20" }), null);
  assert.equal(retentionFor({ org: nova, method: "Pix", netCents: 28_416, paidOn: "2026-12-20" }), null);
  // KYC pendente conta como nova mesmo com conta antiga.
  assert.ok(retentionFor({ org: { ...velha, asaasAccountStatus: "em_analise" }, method: "Cartão", netCents: 10_000, paidOn: "2026-12-20" }));
});

test("fundo recebe 20% do markup e a margem de antecipação inteira", async () => {
  assert.equal(fundContributionCents(546), 109);
  const db = await testDatabase();
  const org = await addOrganization(db, "org-fundo");
  await orgRow(db, org, { createdAt: "2026-01-01T00:00:00.000Z", asaasAccountStatus: "aprovada" });
  await cardSale(db, org);
  // Markup da venda de R$ 297 no cartão: 1,5% + R$ 1,00 = R$ 5,46; fundo fica com 20% = R$ 1,09.
  assert.equal(await fundBalanceCents(db), 109);
  await recordAnticipationFundContribution(db, org, { paymentId: "pay_ant", platformCents: 142, occurredOn: "2026-12-20" });
  await recordAnticipationFundContribution(db, org, { paymentId: "pay_ant", platformCents: 142, occurredOn: "2026-12-20" });
  assert.equal(await fundBalanceCents(db), 251);
});

test("conta nova: retenção visível com data e expira sozinha", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-nova");
  await orgRow(db, org, { createdAt: "2026-12-01T00:00:00.000Z", asaasAccountStatus: "aprovada" });
  await cardSale(db, org);
  const row = await orgRow(db, org);
  const risk = await assessRisk(db, row, "2026-12-20");
  assert.equal(risk.newAccount, true);
  assert.equal(risk.heldCents, 2_822);
  assert.equal(risk.retentions[0].releaseOn, "2027-01-19");
  const later = await assessRisk(db, row, "2027-01-19");
  assert.equal(later.heldCents, 0);
});

test("KYC pendente não saca; estorno vira dívida e bloqueia saque", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-divida");
  const pending = await orgRow(db, org, { createdAt: "2026-01-01T00:00:00.000Z", asaasAccountStatus: "em_analise" });
  await assert.rejects(assertCanWithdraw(db, pending, 1_000, "2026-12-20"), /análise/);

  const approved = await orgRow(db, org, { asaasAccountStatus: "aprovada" });
  const charge = await cardSale(db, org);
  await reverseCharge(db, org, charge.id);
  const today = new Date().toISOString().slice(0, 10);
  const risk = await assessRisk(db, approved, today);
  assert.ok(risk.debtCents > 0);
  await assert.rejects(assertCanWithdraw(db, approved, 1_000, today), /saldo negativo/);
});

test("pausa de cartão acima de 1% ou 3 chargebacks; defesa em 1 clique monta evidências", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-pausa");
  const row = await orgRow(db, org, { createdAt: "2026-01-01T00:00:00.000Z", asaasAccountStatus: "aprovada" });
  const charge = await cardSale(db, org, 100_000);
  await assertCardAllowed(db, row, "2026-12-20");
  const dispute = await openDispute(db, org, { paymentId: "pay_cb1", chargeId: charge.id, amountCents: 2_000, openedOn: "2026-12-20" });
  assert.ok(dispute);
  // 2% das vendas de cartão de 30 dias: acima do limiar de 1%.
  const risk = await assessRisk(db, row, "2026-12-20");
  assert.equal(risk.cardPaused, true);
  await assert.rejects(assertCardAllowed(db, row, "2026-12-20"), /pausado/);

  const defended = await submitDefense(db, org, dispute.id, new Date("2026-12-20T12:00:00.000Z"));
  assert.equal(defended.status, "defesa_enviada");
  const evidence = JSON.parse(defended.evidence) as { tipo: string }[];
  assert.ok(evidence.some((item) => item.tipo === "cobranca"));
  assert.ok(evidence.some((item) => item.tipo === "venda"));
  await assert.rejects(submitDefense(db, org, dispute.id), /já foi enviada/);
});
