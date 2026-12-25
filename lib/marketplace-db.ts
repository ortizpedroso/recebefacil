import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { DB } from "./db";
import { DomainError } from "./errors";
import {
  affiliateCodeFor,
  commissionAvailableOn,
  commissionStatusOn,
  nextReportStatus,
  protocolFor,
  sanctionFor,
  showcaseEligible,
  showcaseMissing,
  splitNet,
  type ReportStatus,
} from "./marketplace";
import {
  affiliateCommissions,
  affiliateLinks,
  catalogImages,
  catalogItems,
  charges,
  contentReports,
  financialEntries,
  moderationEvents,
  organizations,
  sales,
} from "./schema";

export type CatalogRow = typeof catalogItems.$inferSelect;
export type OrgRow = typeof organizations.$inferSelect;

export function showcaseInputOf(item: CatalogRow, org: OrgRow) {
  return {
    enabled: item.showcaseEnabled, active: item.active, kind: item.kind, name: item.name,
    description: item.description, category: item.category, priceCents: item.priceCents,
    commissionBp: item.affiliateCommissionBp, ownershipDeclared: item.ownershipDeclared,
    termsAccepted: Boolean(item.showcaseTermsAcceptedAt), merchantStatus: org.marketplaceStatus,
    showcaseStatus: item.showcaseStatus, merchantDocument: org.document, merchantEmail: org.email,
  };
}
export const isShowcaseItem = (item: CatalogRow, org: OrgRow) => showcaseEligible(showcaseInputOf(item, org));
export const missingForShowcase = (item: CatalogRow, org: OrgRow) => showcaseMissing(showcaseInputOf(item, org));

const normalize = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export async function listShowcase(db: DB, input: { q?: string; category?: string } = {}) {
  const rows = await db.select({ item: catalogItems, org: organizations }).from(catalogItems)
    .innerJoin(organizations, eq(organizations.id, catalogItems.organizationId))
    .where(and(eq(catalogItems.showcaseEnabled, true), eq(catalogItems.active, true)));
  const photos = await db.select({ id: catalogImages.id, itemId: catalogImages.catalogItemId, sortOrder: catalogImages.sortOrder }).from(catalogImages);
  const photoOf = new Map<string, string>();
  for (const p of photos.sort((a, b) => a.sortOrder - b.sortOrder)) if (!photoOf.has(p.itemId)) photoOf.set(p.itemId, p.id);
  const q = normalize(input.q ?? "");
  return rows
    .filter(({ item, org }) => isShowcaseItem(item, org))
    .filter(({ item, org }) => !input.category || normalize(item.category) === normalize(input.category))
    .filter(({ item, org }) => !q || normalize(`${item.name} ${item.description} ${item.category} ${org.tradeName}`).includes(q))
    .map(({ item, org }) => ({ item, org, photoId: photoOf.get(item.id) ?? null }))
    .sort((a, b) => a.item.name.localeCompare(b.item.name));
}

export async function showcaseProduct(db: DB, itemId: string) {
  const [row] = await db.select({ item: catalogItems, org: organizations }).from(catalogItems)
    .innerJoin(organizations, eq(organizations.id, catalogItems.organizationId))
    .where(eq(catalogItems.id, itemId));
  if (!row || !isShowcaseItem(row.item, row.org)) return null;
  const photos = (await db.select({ id: catalogImages.id, sortOrder: catalogImages.sortOrder }).from(catalogImages)
    .where(eq(catalogImages.catalogItemId, itemId))).sort((a, b) => a.sortOrder - b.sortOrder);
  return { ...row, photoIds: photos.map((p) => p.id) };
}

async function audit(db: DB, input: { reportId?: string; merchantOrganizationId: string; catalogItemId?: string; actor: string; action: string; reason?: string }) {
  await db.insert(moderationEvents).values({
    id: randomUUID(), reportId: input.reportId ?? "", merchantOrganizationId: input.merchantOrganizationId,
    catalogItemId: input.catalogItemId ?? "", actor: input.actor, action: input.action,
    reason: input.reason ?? "", createdAt: new Date().toISOString(),
  });
}

export async function requestAffiliation(db: DB, affiliateOrg: OrgRow, catalogItemId: string) {
  if (affiliateOrg.marketplaceStatus !== "ativo") throw new DomainError("Sua conta está suspensa ou banida da vitrine.");
  const found = await showcaseProduct(db, catalogItemId);
  if (!found) throw new DomainError("Produto fora da vitrine.");
  if (found.org.id === affiliateOrg.id) throw new DomainError("Você não pode se afiliar ao próprio produto.");
  const [existing] = await db.select().from(affiliateLinks).where(and(
    eq(affiliateLinks.catalogItemId, catalogItemId), eq(affiliateLinks.affiliateOrganizationId, affiliateOrg.id)));
  if (existing) {
    if (existing.status === "suspensa") throw new DomainError("Sua afiliação a este produto foi suspensa.");
    return existing;
  }
  const id = randomUUID();
  const auto = found.item.affiliateApproval === "automatica" && Boolean(affiliateOrg.asaasWalletId);
  const now = new Date().toISOString();
  const [created] = await db.insert(affiliateLinks).values({
    id, merchantOrganizationId: found.org.id, catalogItemId, affiliateOrganizationId: affiliateOrg.id,
    code: affiliateCodeFor(id), commissionBp: found.item.affiliateCommissionBp,
    status: auto ? "aprovada" : "pendente",
    decisionNote: auto ? "Aprovação automática do lojista." : found.item.affiliateApproval === "automatica" ? "Falta carteira de recebimento do afiliado para aprovar." : "",
    createdAt: now, decidedAt: auto ? now : "",
  }).returning();
  return created;
}

export async function decideAffiliation(db: DB, merchantOrgId: string, linkId: string, approve: boolean, note = "") {
  const [link] = await db.select().from(affiliateLinks).where(and(eq(affiliateLinks.id, linkId), eq(affiliateLinks.merchantOrganizationId, merchantOrgId)));
  if (!link) throw new DomainError("Pedido de afiliação não encontrado.");
  const [item] = await db.select().from(catalogItems).where(eq(catalogItems.id, link.catalogItemId));
  const [affiliate] = await db.select().from(organizations).where(eq(organizations.id, link.affiliateOrganizationId));
  if (approve && !affiliate?.asaasWalletId) throw new DomainError("Afiliado ainda não tem carteira de recebimento aprovada.");
  if (approve && affiliate?.marketplaceStatus !== "ativo") throw new DomainError("Afiliado suspenso ou banido da vitrine.");
  const now = new Date().toISOString();
  const [updated] = await db.update(affiliateLinks).set({
    status: approve ? "aprovada" : "recusada",
    commissionBp: item?.affiliateCommissionBp ?? link.commissionBp,
    decisionNote: note.slice(0, 500), decidedAt: now,
  }).where(eq(affiliateLinks.id, linkId)).returning();
  return updated;
}

// Link rastreado válido para atribuir a venda: aprovado, produto na vitrine,
// afiliado ativo com carteira. Qualquer falha = venda sem comissão, nunca
// comissão para quem não pode receber.
export async function resolveAffiliateLink(db: DB, catalogItemId: string, code: string) {
  if (!code.trim()) return null;
  const [link] = await db.select().from(affiliateLinks).where(and(
    eq(affiliateLinks.catalogItemId, catalogItemId), eq(affiliateLinks.code, code.trim().toLowerCase()),
    eq(affiliateLinks.status, "aprovada")));
  if (!link) return null;
  const found = await showcaseProduct(db, catalogItemId);
  if (!found) return null;
  const [affiliate] = await db.select().from(organizations).where(eq(organizations.id, link.affiliateOrganizationId));
  if (!affiliate || affiliate.marketplaceStatus !== "ativo" || !affiliate.asaasWalletId) return null;
  return { link, affiliate, merchant: found.org, item: found.item };
}

export async function noteSelfPurchaseAttempt(db: DB, linkId: string, affiliateOrgId: string, merchantOrgId: string) {
  await audit(db, { merchantOrganizationId: affiliateOrgId, actor: "sistema", action: "autofraude_tentativa", reason: `Compra pelo próprio link ${linkId} sem comissão.` });
  const events = await db.select().from(moderationEvents).where(and(
    eq(moderationEvents.merchantOrganizationId, affiliateOrgId), eq(moderationEvents.action, "autofraude_tentativa")));
  if (events.length >= 3) {
    await db.update(affiliateLinks).set({ status: "suspensa", decisionNote: "Suspensa por autofraude repetida (compra pelo próprio link).", decidedAt: new Date().toISOString() })
      .where(eq(affiliateLinks.id, linkId));
    await audit(db, { merchantOrganizationId: merchantOrgId, actor: "sistema", action: "afiliacao_suspensa_autofraude", reason: linkId });
  }
}

export type CommissionPlan = {
  linkId: string; affiliateOrganizationId: string; merchantOrganizationId: string;
  catalogItemId: string; saleId: string; commissionBp: number; format: string;
  installments: number; totalGrossCents: number; beforeGrossCents: number; throughGrossCents: number;
};

export async function commissionPlanForCharge(db: DB, chargeId: string): Promise<CommissionPlan | null> {
  const [charge] = await db.select().from(charges).where(eq(charges.id, chargeId));
  if (!charge?.saleId) return null;
  const [sale] = await db.select().from(sales).where(eq(sales.id, charge.saleId));
  if (!sale?.affiliateLinkId || !sale.affiliateOrganizationId || sale.affiliateCommissionBp <= 0) return null;
  const [link] = await db.select().from(affiliateLinks).where(eq(affiliateLinks.id, sale.affiliateLinkId));
  if (!link || link.status !== "aprovada") return null;
  const [item] = await db.select({ format: catalogItems.format }).from(catalogItems).where(eq(catalogItems.id, link.catalogItemId));
  const rows = (await db.select().from(charges).where(eq(charges.saleId, sale.id)))
    .filter((r) => r.status !== "cancelada" && r.number != null).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const totalGrossCents = rows.reduce((sum, r) => sum + r.amountCents, 0);
  const beforeGrossCents = rows.filter((r) => (r.number ?? 0) < (charge.number ?? 0)).reduce((sum, r) => sum + r.amountCents, 0);
  return {
    linkId: link.id, affiliateOrganizationId: sale.affiliateOrganizationId,
    merchantOrganizationId: sale.organizationId, catalogItemId: link.catalogItemId,
    saleId: sale.id, commissionBp: sale.affiliateCommissionBp, format: item?.format ?? "",
    installments: sale.installmentCount ?? 1, totalGrossCents,
    beforeGrossCents, throughGrossCents: beforeGrossCents + charge.amountCents,
  };
}

// Grava comissão + lançamento do afiliado. Idempotente por pagamento.
export async function recordAffiliateCommission(db: DB, plan: CommissionPlan, input: {
  chargeId: string; paymentId: string; grossCents: number; processorFeeCents: number;
  platformFeeCents: number; netCents: number; commissionCents: number; paidOn: string; method: string;
}) {
  const availableOn = commissionAvailableOn(input.paidOn, plan.format);
  const merchantCents = Math.max(0, input.netCents - input.commissionCents);
  const now = new Date().toISOString();
  const [inserted] = await db.insert(affiliateCommissions).values({
    id: randomUUID(), merchantOrganizationId: plan.merchantOrganizationId,
    affiliateOrganizationId: plan.affiliateOrganizationId, affiliateLinkId: plan.linkId,
    catalogItemId: plan.catalogItemId, saleId: plan.saleId, chargeId: input.chargeId,
    paymentId: input.paymentId, grossCents: input.grossCents,
    processorFeeCents: input.processorFeeCents, platformFeeCents: input.platformFeeCents,
    netCents: input.netCents, commissionBp: plan.commissionBp,
    commissionCents: input.commissionCents, merchantCents,
    status: commissionStatusOn(availableOn, input.paidOn), paidOn: input.paidOn, availableOn,
    sourceKey: `comissao:${input.paymentId}`, createdAt: now, updatedAt: now,
  }).onConflictDoNothing({ target: affiliateCommissions.sourceKey }).returning({ id: affiliateCommissions.id });
  if (!inserted) return;
  await db.insert(financialEntries).values({
    id: randomUUID(), organizationId: plan.affiliateOrganizationId, chargeId: input.chargeId,
    paymentId: input.paymentId, kind: "recebimento", method: input.method,
    grossCents: input.commissionCents, processorFeeCents: 0, platformFeeCents: 0,
    netCents: input.commissionCents, occurredOn: input.paidOn, availableOn,
    priceTableVersion: "", reason: "Comissão de afiliado da venda indicada pelo seu link.",
    rule: `Comissão de ${(plan.commissionBp / 100).toFixed(2).replace(".", ",")}% sobre o líquido após taxas; libera após a janela de arrependimento, em ${availableOn}. Reembolso/chargeback debita a comissão.`,
    reversesEntryId: null, sourceKey: `comissao:${input.paymentId}`, createdAt: now,
  }).onConflictDoNothing({ target: [financialEntries.organizationId, financialEntries.sourceKey] });
}

// Reembolso/chargeback/pirataria: comissão vira débito do afiliado, uma vez só.
export async function reverseAffiliateCommission(db: DB, paymentId: string, reversedOn: string, reason: string) {
  const rows = await db.select().from(affiliateCommissions).where(eq(affiliateCommissions.paymentId, paymentId));
  for (const row of rows) {
    if (row.status === "debitada" || row.status === "cancelada") continue;
    await db.update(affiliateCommissions).set({ status: "debitada", updatedAt: new Date().toISOString() }).where(eq(affiliateCommissions.id, row.id));
    await db.insert(financialEntries).values({
      id: randomUUID(), organizationId: row.affiliateOrganizationId, chargeId: row.chargeId,
      paymentId: row.paymentId, kind: "estorno", method: "Pix",
      grossCents: -row.commissionCents, processorFeeCents: 0, platformFeeCents: 0,
      netCents: -row.commissionCents, occurredOn: reversedOn, availableOn: reversedOn,
      priceTableVersion: "", reason, rule: "Comissão de venda desfeita é debitada do afiliado; lançamento original fica como estava.",
      reversesEntryId: null, sourceKey: `estorno-comissao:${row.paymentId}`, createdAt: new Date().toISOString(),
    }).onConflictDoNothing({ target: [financialEntries.organizationId, financialEntries.sourceKey] });
  }
}

export async function createContentReport(db: DB, input: {
  catalogItemId: string; reporterName: string; reporterEmail: string;
  originalWork: string; evidence: string; goodFaith: boolean;
}) {
  const name = input.reporterName.trim(); const email = input.reporterEmail.trim().toLowerCase();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("Informe seu nome e um e-mail válido.");
  if (input.originalWork.trim().length < 10 || input.evidence.trim().length < 20)
    throw new DomainError("Descreva a obra original e junte a prova de autoria/licença com detalhe.");
  if (!input.goodFaith) throw new DomainError("Confirme a declaração de boa-fé para denunciar.");
  const [item] = await db.select().from(catalogItems).where(eq(catalogItems.id, input.catalogItemId));
  if (!item) throw new DomainError("Produto não encontrado.");
  const id = randomUUID(); const now = new Date().toISOString();
  const [created] = await db.insert(contentReports).values({
    id, protocol: protocolFor(id, now), merchantOrganizationId: item.organizationId,
    catalogItemId: item.id, reporterName: name.slice(0, 160), reporterEmail: email,
    originalWork: input.originalWork.trim().slice(0, 2000), evidence: input.evidence.trim().slice(0, 4000),
    goodFaith: true, status: "recebida", createdAt: now, updatedAt: now,
  }).returning();
  await audit(db, { reportId: id, merchantOrganizationId: item.organizationId, catalogItemId: item.id, actor: "denunciante", action: "denuncia_recebida", reason: created.protocol });
  return created;
}

async function reportOf(db: DB, reportId: string) {
  const [report] = await db.select().from(contentReports).where(eq(contentReports.id, reportId));
  if (!report) throw new DomainError("Denúncia não encontrada.");
  return report;
}

function transition(report: { status: string }, action: string): ReportStatus {
  const next = nextReportStatus(report.status as ReportStatus, action);
  if (!next) throw new DomainError("Esta etapa não é permitida no estado atual da denúncia.");
  return next;
}

// Remoção cautelar: sai da vitrine e pausa novas vendas, sem apagar histórico.
export async function precautionaryRemoval(db: DB, reportId: string, actor: string, reason: string) {
  const report = await reportOf(db, reportId);
  const status = transition(report, "remover_cautelar");
  const now = new Date().toISOString();
  await db.update(contentReports).set({ status, updatedAt: now }).where(eq(contentReports.id, reportId));
  await db.update(catalogItems).set({ showcaseStatus: "removido_cautelar", active: false }).where(eq(catalogItems.id, report.catalogItemId));
  await audit(db, { reportId, merchantOrganizationId: report.merchantOrganizationId, catalogItemId: report.catalogItemId, actor, action: "remocao_cautelar", reason });
}

export async function submitReportDefense(db: DB, merchantOrgId: string, reportId: string, defense: string) {
  const report = await reportOf(db, reportId);
  if (report.merchantOrganizationId !== merchantOrgId) throw new DomainError("Denúncia não encontrada.");
  if (defense.trim().length < 20) throw new DomainError("Apresente a licença/autorização com detalhe (mínimo 20 caracteres).");
  const status = transition(report, "defender");
  const now = new Date().toISOString();
  await db.update(contentReports).set({ status, defense: defense.trim().slice(0, 4000), defenseAt: now, updatedAt: now }).where(eq(contentReports.id, reportId));
  await audit(db, { reportId, merchantOrganizationId: merchantOrgId, catalogItemId: report.catalogItemId, actor: "lojista", action: "defesa_enviada" });
}

export async function decideContentReport(db: DB, reportId: string, actor: string, input: { confirmed: boolean; largeScale?: boolean; decision: string }) {
  const report = await reportOf(db, reportId);
  if (input.decision.trim().length < 10) throw new DomainError("A decisão precisa ser fundamentada.");
  const status = transition(report, input.confirmed ? "decidir_procedente" : "decidir_improcedente");
  const prior = (await db.select().from(contentReports).where(and(
    eq(contentReports.merchantOrganizationId, report.merchantOrganizationId),
    eq(contentReports.status, "decidida_procedente")))).filter((r) => r.id !== reportId).length
    + (await db.select().from(contentReports).where(and(
      eq(contentReports.merchantOrganizationId, report.merchantOrganizationId),
      eq(contentReports.status, "encerrada")))).filter((r) => r.id !== reportId && r.sanction && r.sanction !== "nenhuma").length;
  const sanction = sanctionFor({ confirmed: input.confirmed, priorConfirmed: prior, largeScale: Boolean(input.largeScale) });
  const now = new Date().toISOString();
  await db.update(contentReports).set({
    status, decision: input.decision.trim().slice(0, 4000), sanction,
    decidedBy: actor, decidedAt: now, updatedAt: now,
  }).where(eq(contentReports.id, reportId));
  if (input.confirmed) {
    await db.update(catalogItems).set({ showcaseStatus: "suspenso", active: false, showcaseEnabled: false }).where(eq(catalogItems.id, report.catalogItemId));
    await db.update(affiliateLinks).set({ status: "suspensa", decisionNote: "Afiliação encerrada por pirataria confirmada.", decidedAt: now })
      .where(eq(affiliateLinks.catalogItemId, report.catalogItemId));
    const commissions = await db.select().from(affiliateCommissions).where(eq(affiliateCommissions.catalogItemId, report.catalogItemId));
    for (const c of commissions) await reverseAffiliateCommission(db, c.paymentId, now.slice(0, 10), "Comissão cancelada: produto removido por pirataria confirmada.");
    await db.update(organizations).set({
      marketplaceStatus: sanction === "banir_conta" ? "banido" : "suspenso",
      marketplaceStatusReason: `Pirataria confirmada na denúncia ${report.protocol}.`,
      marketplaceStatusAt: now,
    }).where(eq(organizations.id, report.merchantOrganizationId));
  } else {
    await db.update(catalogItems).set({ showcaseStatus: "ativo", active: true }).where(eq(catalogItems.id, report.catalogItemId));
  }
  await audit(db, { reportId, merchantOrganizationId: report.merchantOrganizationId, catalogItemId: report.catalogItemId, actor, action: input.confirmed ? "decisao_procedente" : "decisao_improcedente", reason: `${sanction}: ${input.decision.trim().slice(0, 300)}` });
  return { status, sanction };
}

export async function submitReportAppeal(db: DB, merchantOrgId: string, reportId: string, appeal: string) {
  const report = await reportOf(db, reportId);
  if (report.merchantOrganizationId !== merchantOrgId) throw new DomainError("Denúncia não encontrada.");
  if (appeal.trim().length < 20) throw new DomainError("Fundamente o recurso (mínimo 20 caracteres).");
  const status = transition(report, "recorrer");
  const now = new Date().toISOString();
  await db.update(contentReports).set({ status, appeal: appeal.trim().slice(0, 4000), appealAt: now, updatedAt: now }).where(eq(contentReports.id, reportId));
  await audit(db, { reportId, merchantOrganizationId: merchantOrgId, catalogItemId: report.catalogItemId, actor: "lojista", action: "recurso_enviado" });
}

// Recurso julgado por outra pessoa: quem decidiu não julga o próprio recurso.
export async function decideReportAppeal(db: DB, reportId: string, actor: string, input: { uphold: boolean; decision: string }) {
  const report = await reportOf(db, reportId);
  if (report.status !== "recurso") throw new DomainError("Não há recurso aguardando julgamento.");
  if (actor === report.decidedBy) throw new DomainError("O recurso precisa ser julgado por outra pessoa.");
  if (input.decision.trim().length < 10) throw new DomainError("A decisão do recurso precisa ser fundamentada.");
  const now = new Date().toISOString();
  await db.update(contentReports).set({
    status: "encerrada", appealDecision: input.decision.trim().slice(0, 4000),
    appealDecidedBy: actor, updatedAt: now,
    ...(input.uphold ? {} : { sanction: "nenhuma" }),
  }).where(eq(contentReports.id, reportId));
  if (!input.uphold && report.sanction && report.sanction !== "nenhuma") {
    await db.update(organizations).set({ marketplaceStatus: "ativo", marketplaceStatusReason: `Sanção revertida em recurso da denúncia ${report.protocol}.`, marketplaceStatusAt: now })
      .where(eq(organizations.id, report.merchantOrganizationId));
    await db.update(catalogItems).set({ showcaseStatus: "ativo", active: true }).where(eq(catalogItems.id, report.catalogItemId));
  }
  await audit(db, { reportId, merchantOrganizationId: report.merchantOrganizationId, catalogItemId: report.catalogItemId, actor, action: input.uphold ? "recurso_mantido" : "recurso_revertido", reason: input.decision.trim().slice(0, 300) });
}

export async function marketplacePanel(db: DB, orgId: string) {
  const [received, mine, commissionsEarned, commissionsPaid, reports, events] = await Promise.all([
    db.select().from(affiliateLinks).where(eq(affiliateLinks.merchantOrganizationId, orgId)).orderBy(desc(affiliateLinks.createdAt)),
    db.select().from(affiliateLinks).where(eq(affiliateLinks.affiliateOrganizationId, orgId)).orderBy(desc(affiliateLinks.createdAt)),
    db.select().from(affiliateCommissions).where(eq(affiliateCommissions.affiliateOrganizationId, orgId)).orderBy(desc(affiliateCommissions.createdAt)),
    db.select().from(affiliateCommissions).where(eq(affiliateCommissions.merchantOrganizationId, orgId)).orderBy(desc(affiliateCommissions.createdAt)),
    db.select().from(contentReports).where(eq(contentReports.merchantOrganizationId, orgId)).orderBy(desc(contentReports.createdAt)),
    db.select().from(moderationEvents).where(eq(moderationEvents.merchantOrganizationId, orgId)).orderBy(desc(moderationEvents.createdAt)),
  ]);
  return { received, mine, commissionsEarned, commissionsPaid, reports, events };
}

export { splitNet };
