import assert from "node:assert/strict";
import test from "node:test";
import { and, eq } from "drizzle-orm";
import { splitFor } from "./asaas-checkout";
import { recordPaymentEntry, recordReversalEntries } from "./financial-ledger";
import {
  createContentReport, decideAffiliation, decideContentReport, decideReportAppeal,
  listShowcase, precautionaryRemoval, requestAffiliation, submitReportAppeal, submitReportDefense,
} from "./marketplace-db";
import { cents } from "./money";
import { submitBuyerForm } from "./pay-buyer";
import { affiliateCommissions, affiliateLinks, catalogItems, charges, financialEntries, organizations, sales, subscriptions } from "./schema";
import { addOrganization, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

async function orgRow(db: Awaited<ReturnType<typeof testDatabase>>, id: string) {
  const [row] = await db.select().from(organizations).where(eq(organizations.id, id));
  return row;
}

test("vitrine opt-in, afiliação, split/extrato três lados, janela e estorno da comissão", async () => {
  const db = await testDatabase();
  const merchant = await addOrganization(db, "org-lojista");
  const affiliate = await addOrganization(db, "org-afiliado");
  await db.update(organizations).set({ document: "12.345.678/0001-90", email: "suporte@loja.com.br", tradeName: "Loja" }).where(eq(organizations.id, merchant));
  await db.update(organizations).set({ document: "98.765.432/0001-10", email: "afiliado@x.com", tradeName: "Afiliado", asaasWalletId: "wallet-afiliado" }).where(eq(organizations.id, affiliate));
  await db.insert(subscriptions).values({ id: "sub-lojista", organizationId: merchant, planCode: "integrado", status: "ativa", trialEndsOn: "2027-01-31", periodEndsOn: "2027-01-31" });

  const fora = await insertCatalog(db, merchant, { kind: "servico", name: "Limpeza local", description: "Serviço de limpeza residencial na cidade.", category: "Serviços", sku: "", priceCents: cents(15000) });
  const item = await insertCatalog(db, merchant, {
    kind: "produto", name: "Curso de planilhas", description: "Curso completo com aulas e certificado.", category: "Educação", sku: "",
    priceCents: cents(19700), format: "digital", showcaseEnabled: true, affiliateCommissionBp: 5000,
    affiliateApproval: "manual", ownershipDeclared: true, showcaseTermsAccepted: true,
  });
  const showcase = await listShowcase(db, { q: "planilhas" });
  assert.deepEqual(showcase.map(({ item: i }) => i.id), [item]);
  assert.equal((await listShowcase(db)).some(({ item: i }) => i.id === fora), false);

  const link = await requestAffiliation(db, await orgRow(db, affiliate), item);
  assert.equal(link.status, "pendente");
  await decideAffiliation(db, merchant, link.id, true);

  const split = splitFor("wallet-lojista", { grossCents: 19700, method: "pix", marginBp: 150, marginFixedCents: 100, affiliate: { walletId: "wallet-afiliado", commissionBp: 5000 } });
  assert.deepEqual(split, [
    { walletId: "wallet-lojista", fixedValue: 97.01 },
    { walletId: "wallet-afiliado", fixedValue: 97 },
  ]);

  const bought = await submitBuyerForm(db, {
    nome: "Compradora", email: "compradora@x.com", whatsapp: "(11) 98877-1020",
    document: "529.982.247-25", catalogItemId: item, affiliateCode: link.code,
  }, { ip: null, now: new Date("2026-12-25T12:00:00Z") });
  assert.equal(bought.ok, true);
  const [sale] = await db.select().from(sales).where(eq(sales.organizationId, merchant));
  assert.equal(sale.affiliateOrganizationId, affiliate);
  assert.equal(sale.affiliateCommissionBp, 5000);
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, sale.id));

  const receipt = { chargeId: charge.id, paymentId: "pay-1", amountCents: 19700, lateFeeCents: 0, paidOn: "2026-12-25", method: "Pix", installments: 1, idempotencyKey: "asaas:pay-1" };
  await recordPaymentEntry(db, merchant, receipt);
  await recordPaymentEntry(db, merchant, receipt); // replay não duplica
  const [commission] = await db.select().from(affiliateCommissions);
  assert.equal(commission.grossCents, 19700);
  assert.equal(commission.netCents, 19401);
  assert.equal(commission.commissionCents, 9700);
  assert.equal(commission.merchantCents, 9701);
  assert.equal(commission.availableOn, "2027-01-01");
  assert.equal(commission.status, "aguardando_janela");
  const entries = await db.select().from(financialEntries);
  assert.equal(entries.find((e) => e.organizationId === merchant)?.netCents, 9701);
  const affiliateEntry = entries.find((e) => e.organizationId === affiliate);
  assert.equal(affiliateEntry?.netCents, 9700);
  assert.equal(affiliateEntry?.availableOn, "2027-01-01");

  await recordReversalEntries(db, merchant, ["pay-1"], "2026-12-28");
  await recordReversalEntries(db, merchant, ["pay-1"], "2026-12-28");
  const [after] = await db.select().from(affiliateCommissions);
  assert.equal(after.status, "debitada");
  const reversals = await db.select().from(financialEntries).where(and(eq(financialEntries.organizationId, affiliate), eq(financialEntries.kind, "estorno")));
  assert.equal(reversals.length, 1);
  assert.equal(reversals[0].netCents, -9700);
});

test("anti-pirataria: denúncia, cautelar, defesa, suspensão, recurso por outra pessoa e reversão", async () => {
  const db = await testDatabase();
  const merchant = await addOrganization(db, "org-pirata");
  await db.update(organizations).set({ document: "12.345.678/0001-90", email: "suporte@loja.com.br" }).where(eq(organizations.id, merchant));
  const item = await insertCatalog(db, merchant, {
    kind: "produto", name: "Curso denunciado", description: "Curso completo com aulas e certificado.", category: "Educação", sku: "",
    priceCents: cents(19700), format: "digital", showcaseEnabled: true, affiliateCommissionBp: 5000,
    ownershipDeclared: true, showcaseTermsAccepted: true,
  });
  const report = await createContentReport(db, {
    catalogItemId: item, reporterName: "Autora Original", reporterEmail: "autora@x.com",
    originalWork: "Curso original registrado em 2025", evidence: "Registro, arquivos-fonte e comparação aula a aula com o produto denunciado.",
    goodFaith: true,
  });
  assert.match(report.protocol, /^DEN-/);
  await precautionaryRemoval(db, report.id, "moderadora@x.com", "Denúncia fundamentada.");
  assert.equal((await listShowcase(db)).length, 0);
  await submitReportDefense(db, merchant, report.id, "Anexo contrato de licença assinado com a autora em 2025.");
  const decided = await decideContentReport(db, report.id, "moderadora@x.com", { confirmed: true, decision: "Licença não cobre revenda; pirataria confirmada." });
  assert.equal(decided.sanction, "suspender_conta");
  assert.equal((await orgRow(db, merchant)).marketplaceStatus, "suspenso");
  const [paused] = await db.select().from(catalogItems).where(eq(catalogItems.id, item));
  assert.equal(paused.active, false);
  assert.equal(paused.showcaseEnabled, false);

  await submitReportAppeal(db, merchant, report.id, "A licença cobre revenda na cláusula 4, documento completo anexo.");
  await assert.rejects(() => decideReportAppeal(db, report.id, "moderadora@x.com", { uphold: false, decision: "Cláusula 4 cobre a revenda." }), /outra pessoa/);
  await decideReportAppeal(db, report.id, "revisor@x.com", { uphold: false, decision: "Cláusula 4 cobre a revenda; sanção revertida." });
  assert.equal((await orgRow(db, merchant)).marketplaceStatus, "ativo");
  const [restored] = await db.select().from(catalogItems).where(eq(catalogItems.id, item));
  assert.equal(restored.active, true);
  assert.equal((await db.select().from(affiliateLinks)).length, 0);
});
