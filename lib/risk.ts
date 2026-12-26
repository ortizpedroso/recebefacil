import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { shiftDays } from "./dates";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { enqueueOutbox } from "./outbox";
import { lockEffects, lockLevel, nextReviewOn, scoreRisk } from "./risk-score";
import {
  charges,
  clients,
  disputes,
  financialEntries,
  guaranteeFundEntries,
  organizations,
  payments,
  riskEvents,
  riskRetentions,
  sales,
  withdrawals,
} from "./schema";

// Risco e fundo (spec v2, seção 9) — nunca prejuízo, sem reserva escondida.
// Regras versionadas e públicas: mudou a regra, nova versão; venda antiga segue a regra dela.
export const RISK_RULES = {
  version: "2026-12-25",
  // Conta nova: primeiros 60 dias ou KYC ainda não aprovado.
  newAccountDays: 60,
  // Retenção declarada só para conta nova, só no cartão: 10% do líquido por até 30 dias.
  retentionBp: 1000,
  retentionDays: 30,
  // Fundo: 20% do markup de cada venda + 100% da margem de antecipação.
  fundMarkupShareBp: 2000,
  // Pausa de cartão: chargeback acima de 1% das vendas de cartão em 30 dias ou 3 casos no mês.
  chargebackPauseBp: 90,
  chargebackPauseCases: 3,
  // Exposição: quanto pode estar sacado dentro da janela de contestação (32 dias do cartão).
  contestWindowDays: 32,
  newAccountExposureLimitCents: 500_000, // R$ 5.000 até criar histórico
  establishedExposureMultiple: 2, // 2× o líquido de cartão dos últimos 30 dias
  aggregateExposureFundMultiple: 10, // plataforma: exposição total ≤ 10× o fundo
  // Antecipação só com histórico mínimo.
  anticipationMinAccountDays: 30,
} as const;

type Org = typeof organizations.$inferSelect;

export function accountAgeDays(org: Pick<Org, "createdAt">, on: string): number {
  const created = org.createdAt.slice(0, 10);
  const ms = Date.parse(`${on}T00:00:00Z`) - Date.parse(`${created}T00:00:00Z`);
  return Number.isNaN(ms) ? 0 : Math.max(0, Math.floor(ms / 86_400_000));
}

export function isNewAccount(org: Pick<Org, "createdAt" | "asaasAccountStatus">, on: string): boolean {
  return accountAgeDays(org, on) < RISK_RULES.newAccountDays || org.asaasAccountStatus !== "aprovada";
}

// Retenção da venda: zero para lojista estabelecido e limpo — é o diferencial, sem reserva padrão.
export function retentionFor(input: { org: Pick<Org, "createdAt" | "asaasAccountStatus">; method: string; netCents: number; paidOn: string }) {
  if (input.method !== "Cartão" || input.netCents <= 0 || !isNewAccount(input.org, input.paidOn)) return null;
  const amountCents = Math.round((input.netCents * RISK_RULES.retentionBp) / 10_000);
  if (amountCents <= 0) return null;
  return {
    amountCents,
    percentBp: RISK_RULES.retentionBp,
    releaseOn: shiftDays(input.paidOn, RISK_RULES.retentionDays),
    reason: "Conta nova: retenção de risco declarada de 10% do líquido desta venda de cartão.",
    rule: `Regra ${RISK_RULES.version}: conta com menos de ${RISK_RULES.newAccountDays} dias ou cadastro em análise retém 10% do cartão por até ${RISK_RULES.retentionDays} dias. Lojista estabelecido retém zero.`,
  };
}

export function fundContributionCents(platformFeeCents: number): number {
  return Math.max(0, Math.round((platformFeeCents * RISK_RULES.fundMarkupShareBp) / 10_000));
}

// Chamado no recebimento confirmado: fundo recebe 20% do markup e, se conta nova no cartão,
// nasce a retenção declarada da venda. Idempotente por pagamento (webhook duplicado não duplica).
export async function recordRiskOnReceipt(
  db: DB,
  org: Org,
  input: { chargeId: string; paymentId: string; method: string; netCents: number; platformFeeCents: number; fundExtraCents?: number; paidOn: string },
): Promise<void> {
  const now = new Date().toISOString();
  const fund = fundContributionCents(input.platformFeeCents) + Math.max(0, input.fundExtraCents ?? 0);
  if (fund > 0) {
    await db
      .insert(guaranteeFundEntries)
      .values({
        id: randomUUID(),
        organizationId: org.id,
        paymentId: input.paymentId,
        kind: "aporte_markup",
        amountCents: fund,
        occurredOn: input.paidOn,
        reason: "20% do markup e, em infoproduto de vitrine, 0,5 ponto extra reservados no fundo de garantia.",
        sourceKey: `fundo:markup:${input.paymentId}`,
        createdAt: now,
      })
      .onConflictDoNothing({ target: [guaranteeFundEntries.organizationId, guaranteeFundEntries.sourceKey] });
  }
  const retention = retentionFor({ org, method: input.method, netCents: input.netCents, paidOn: input.paidOn });
  if (retention) {
    await db
      .insert(riskRetentions)
      .values({
        id: randomUUID(),
        organizationId: org.id,
        paymentId: input.paymentId,
        chargeId: input.chargeId,
        amountCents: retention.amountCents,
        percentBp: retention.percentBp,
        status: "ativa",
        reason: retention.reason,
        rule: retention.rule,
        ruleVersion: RISK_RULES.version,
        startsOn: input.paidOn,
        releaseOn: retention.releaseOn,
        sourceKey: `retencao:${input.paymentId}`,
        createdAt: now,
      })
      .onConflictDoNothing({ target: [riskRetentions.organizationId, riskRetentions.sourceKey] });
  }
}

// Margem de antecipação entra inteira no fundo, no ato.
export async function recordAnticipationFundContribution(
  db: DB,
  organizationId: string,
  input: { paymentId: string; platformCents: number; occurredOn: string },
): Promise<void> {
  if (input.platformCents <= 0) return;
  await db
    .insert(guaranteeFundEntries)
    .values({
      id: randomUUID(),
      organizationId,
      paymentId: input.paymentId,
      kind: "aporte_antecipacao",
      amountCents: input.platformCents,
      occurredOn: input.occurredOn,
      reason: "Margem de antecipação da plataforma reservada no fundo de garantia.",
      sourceKey: `fundo:antecipacao:${input.paymentId}`,
      createdAt: new Date().toISOString(),
    })
    .onConflictDoNothing({ target: [guaranteeFundEntries.organizationId, guaranteeFundEntries.sourceKey] });
}

export async function fundBalanceCents(db: DB): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${guaranteeFundEntries.amountCents}), 0)::int` })
    .from(guaranteeFundEntries);
  return Number(row?.total ?? 0);
}

// Retenções vencidas expiram sozinhas; devolve quantas caíram.
export async function releaseExpiredRetentions(db: DB, today: string): Promise<number> {
  const rows = await db
    .update(riskRetentions)
    .set({ status: "liberada" })
    .where(and(eq(riskRetentions.status, "ativa"), lte(riskRetentions.releaseOn, today)))
    .returning({ id: riskRetentions.id });
  return rows.length;
}

export type RiskAssessment = {
  newAccount: boolean;
  kycApproved: boolean;
  heldCents: number;
  retentions: (typeof riskRetentions.$inferSelect)[];
  availableNowCents: number;
  hasLedger: boolean;
  debtCents: number;
  exposureCents: number;
  exposureLimitCents: number;
  cardSales30dCents: number;
  chargebacks30d: number;
  chargebackBp: number;
  cardPaused: boolean;
  cardPauseReason: string;
  disputes: (typeof disputes.$inferSelect)[];
  fundBalanceCents: number;
  score: number; band: string; level: number; reasons: string[]; totalLock: boolean;
};

export async function assessRisk(db: DB, org: Org, today: string): Promise<RiskAssessment> {
  await releaseExpiredRetentions(db, today);
  const since30 = shiftDays(today, -30);
  const windowStart = shiftDays(today, -RISK_RULES.contestWindowDays);
  const [held, entries, cardRows, disputeRows, withdrawnRows, fund] = await Promise.all([
    db
      .select()
      .from(riskRetentions)
      .where(and(eq(riskRetentions.organizationId, org.id), eq(riskRetentions.status, "ativa")))
      .orderBy(asc(riskRetentions.releaseOn)),
    db.select().from(financialEntries).where(eq(financialEntries.organizationId, org.id)),
    db
      .select()
      .from(financialEntries)
      .where(
        and(
          eq(financialEntries.organizationId, org.id),
          eq(financialEntries.method, "Cartão"),
          eq(financialEntries.kind, "recebimento"),
          gte(financialEntries.occurredOn, since30),
        ),
      ),
    db
      .select()
      .from(disputes)
      .where(and(eq(disputes.organizationId, org.id), gte(disputes.openedOn, since30)))
      .orderBy(desc(disputes.openedOn)),
    db
      .select()
      .from(withdrawals)
      .where(
        and(
          eq(withdrawals.organizationId, org.id),
          inArray(withdrawals.status, ["pendente", "processando", "pago"]),
          gte(withdrawals.createdAt, `${windowStart}T00:00:00.000Z`),
        ),
      ),
    fundBalanceCents(db),
  ]);
  const heldCents = held.reduce((sum, row) => sum + row.amountCents, 0);
  const availableNowCents = entries.filter((row) => row.availableOn <= today).reduce((sum, row) => sum + row.netCents, 0);
  const cardSales30dCents = cardRows.reduce((sum, row) => sum + row.grossCents, 0);
  const chargebackCents = disputeRows.reduce((sum, row) => sum + row.amountCents, 0);
  const chargebackBp = cardSales30dCents > 0 ? Math.round((chargebackCents * 10_000) / cardSales30dCents) : 0;
  const cardPaused = disputeRows.length >= RISK_RULES.chargebackPauseCases || chargebackBp > RISK_RULES.chargebackPauseBp;
  const newAccount = isNewAccount(org, today);
  const exposureCents = withdrawnRows.reduce((sum, row) => sum + row.amountCents, 0);
  const exposureLimitCents = newAccount
    ? RISK_RULES.newAccountExposureLimitCents
    : Math.max(RISK_RULES.newAccountExposureLimitCents, cardRows.reduce((sum, row) => sum + row.netCents, 0) * RISK_RULES.establishedExposureMultiple);
  const scored = scoreRisk({chargebackBp, refundBp:0, fraudPoints: org.marketplaceStatus==="banido"?20:org.marketplaceStatus==="suspenso"?12:0, velocityPoints:0, productPoints:0, kycPoints: org.asaasAccountStatus==="aprovada"?0:7, sales30d: cardRows.length});
  const level = Math.max(org.riskLevel ?? 0, lockLevel({chargebackBp, refundBp:0, fraudPoints:0, velocityPoints:0, productPoints:0, kycPoints:0, sales30d:cardRows.length, score:scored.score, strongIndicia:(org.riskLevel??0)>=2, confirmedPiracyOrFraud:org.marketplaceStatus!=="ativo", repeatOrScale:org.marketplaceStatus==="banido"}));
  return {
    score: Math.max(org.riskScore ?? 0, scored.score), band: scored.band, level, reasons: scored.reasons, totalLock: lockEffects(level).total,
    newAccount,
    kycApproved: org.asaasAccountStatus === "aprovada",
    heldCents,
    retentions: held,
    availableNowCents,
    hasLedger: entries.length > 0,
    debtCents: Math.max(0, -availableNowCents),
    exposureCents,
    exposureLimitCents,
    cardSales30dCents,
    chargebacks30d: disputeRows.length,
    chargebackBp,
    cardPaused,
    cardPauseReason: cardPaused
      ? `Cartão pausado para revisão: ${disputeRows.length} chargeback(s) em 30 dias (${(chargebackBp / 100).toFixed(2).replace(".", ",")}% das vendas de cartão). Limiar publicado: 0,9% ou ${RISK_RULES.chargebackPauseCases} casos no mês. Pix e boleto seguem.`
      : "",
    disputes: disputeRows,
    fundBalanceCents: fund,
  };
}

// Trava de saque: KYC pendente recebe mas não saca; saldo negativo (estorno virou dívida) bloqueia
// até quitar; exposição acima do limite pausa saque/antecipação. Sempre com motivo em português simples.
export async function assertCanWithdraw(db: DB, org: Org, amountCents: number, today: string): Promise<RiskAssessment> {
  const risk = await assessRisk(db, org, today);
  if (risk.totalLock) throw new DomainError("Saque travado por risco até resolver os clientes e a revisão. Veja motivo, valor e prazo no painel Financeiro.");
  if (!risk.kycApproved) throw new DomainError("Seu cadastro ainda está em análise: você já recebe, mas o saque libera quando a análise aprovar.");
  if (risk.debtCents > 0)
    throw new DomainError(
      `Saque bloqueado: há saldo negativo de estorno a compensar. As próximas vendas abatem a dívida e o saque libera ao quitar.`,
    );
  if (risk.exposureCents + amountCents > risk.exposureLimitCents)
    throw new DomainError(
      "Saque pausado pelo limite de exposição da conta nova: parte do que já saiu ainda está na janela de contestação do cartão. O limite sobe com histórico limpo.",
    );
  if (risk.hasLedger && amountCents > Math.max(0, risk.availableNowCents - risk.heldCents))
    throw new DomainError("O valor passa do saldo liberado (descontada a retenção declarada, quando houver).");
  return risk;
}

export async function assertCardAllowed(db: DB, org: Org, today: string): Promise<void> {
  const risk = await assessRisk(db, org, today);
  if (risk.cardPaused) throw new DomainError("Cartão temporariamente pausado nesta loja para revisão. Pix e boleto continuam disponíveis.");
}

// Abre a disputa (chargeback) com prazo de defesa; idempotente por pagamento.
export async function openDispute(
  db: DB,
  organizationId: string,
  input: { paymentId: string; chargeId: string; amountCents: number; openedOn: string; deadlineDays?: number },
) {
  const now = new Date().toISOString();
  const [row] = await db
    .insert(disputes)
    .values({
      id: randomUUID(),
      organizationId,
      paymentId: input.paymentId,
      chargeId: input.chargeId,
      amountCents: input.amountCents,
      status: "aberta",
      openedOn: input.openedOn,
      deadlineOn: shiftDays(input.openedOn, input.deadlineDays ?? 7),
      evidence: "[]",
      defenseSentAt: null,
      sourceKey: `chargeback:${input.paymentId}`,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: [disputes.organizationId, disputes.sourceKey] })
    .returning();
  if (row) {
    await enqueueOutbox(db, {
      organizationId,
      topic: "chargeback.aberto",
      dedupeKey: row.id,
      payload: { disputeId: row.id, paymentId: input.paymentId, amountCents: input.amountCents, deadlineOn: row.deadlineOn },
    });
  }
  return row ?? null;
}

// Defesa em 1 clique: monta o pacote com o que a plataforma já tem (venda, cobrança, pagamento,
// cliente e entrega) e enfileira o envio. O lojista não precisa caçar documento.
export async function submitDefense(db: DB, organizationId: string, disputeId: string, now = new Date()) {
  const [dispute] = await db
    .select()
    .from(disputes)
    .where(and(eq(disputes.organizationId, organizationId), eq(disputes.id, disputeId)));
  if (!dispute) throw new DomainError("Disputa não encontrada.");
  if (dispute.status !== "aberta") throw new DomainError("A defesa desta disputa já foi enviada ou ela já foi encerrada.");
  const [charge] = await db.select().from(charges).where(eq(charges.id, dispute.chargeId));
  const [payment] = await db.select().from(payments).where(eq(payments.id, dispute.paymentId));
  const [sale] = charge?.saleId ? await db.select().from(sales).where(eq(sales.id, charge.saleId)) : [];
  const [client] = charge ? await db.select().from(clients).where(eq(clients.id, charge.clientId)) : [];
  const evidence = [
    charge ? { tipo: "cobranca", codigo: charge.code, valorCentavos: charge.amountCents, vencimento: charge.dueOn, status: charge.status } : null,
    payment ? { tipo: "pagamento", valorCentavos: payment.amountCents, pagoEm: payment.paidOn, meio: payment.method } : null,
    sale ? { tipo: "venda", codigo: sale.code, totalCentavos: sale.totalCents, vendidaEm: sale.soldOn, origem: sale.source } : null,
    client ? { tipo: "comprador", nome: client.name, email: client.email } : null,
  ].filter(Boolean);
  const [updated] = await db
    .update(disputes)
    .set({ status: "defesa_enviada", evidence: JSON.stringify(evidence), defenseSentAt: now.toISOString(), updatedAt: now.toISOString() })
    .where(eq(disputes.id, dispute.id))
    .returning();
  await enqueueOutbox(db, {
    organizationId,
    topic: "chargeback.defesa",
    dedupeKey: dispute.id,
    payload: { disputeId: dispute.id, paymentId: dispute.paymentId, evidence },
    now,
  });
  return updated;
}

export async function applyRiskLock(db: DB, organizationId: string, input:{level:number;score:number;reason:string;amountCents?:number;actor:string;now?:Date}) {
  const now=input.now??new Date(); const review=nextReviewOn(now.toISOString());
  const snapshot=JSON.stringify({level:input.level,score:input.score,reason:input.reason,amountCents:input.amountCents??0,nextReviewOn:review,effects:lockEffects(input.level)});
  const [event]=await db.insert(riskEvents).values({id:randomUUID(),organizationId,level:input.level,score:input.score,reason:input.reason,rule:`Regra ${RISK_RULES.version}: nível ${input.level}, defesa em 5 dias, revisão a cada 30 dias.`,amountCents:input.amountCents??0,snapshot,nextReviewOn:review,createdAt:now.toISOString(),updatedAt:now.toISOString()}).returning();
  await db.update(organizations).set({riskLevel:input.level,riskScore:input.score,riskReason:input.reason,riskLockedAt:input.level>=2?now.toISOString():"",riskNextReviewOn:review,marketplaceStatus:input.level>=4?"banido":input.level>=3?"suspenso":undefined}).where(eq(organizations.id,organizationId));
  await enqueueOutbox(db,{organizationId,topic:"risco.trava",dedupeKey:event.id,payload:{eventId:event.id,level:input.level,reason:input.reason,nextReviewOn:review},now});
  return event;
}
export async function defendRiskEvent(db:DB,organizationId:string,eventId:string,defense:string,now=new Date()){
 const [row]=await db.update(riskEvents).set({defense,defenseAt:now.toISOString(),updatedAt:now.toISOString()}).where(and(eq(riskEvents.organizationId,organizationId),eq(riskEvents.id,eventId))).returning();
 if(!row)throw new DomainError("Evento de risco não encontrado."); return row;
}
export async function appealRiskEvent(db:DB,organizationId:string,eventId:string,appeal:string,now=new Date()){
 const [row]=await db.update(riskEvents).set({appeal,appealAt:now.toISOString(),updatedAt:now.toISOString()}).where(and(eq(riskEvents.organizationId,organizationId),eq(riskEvents.id,eventId))).returning();
 if(!row)throw new DomainError("Evento de risco não encontrado."); return row;
}
export async function assertSaleAllowed(db:DB,org:Org,today:string){const risk=await assessRisk(db,org,today);if(risk.totalLock)throw new DomainError("Vendas travadas por risco até resolver os clientes e a revisão.");return risk;}
