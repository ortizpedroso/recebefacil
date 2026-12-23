import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { customerContact, isAsaasUrl, stageOf, type AsaasPayment } from "./asaas";
import { shiftDays, todayIn } from "./dates";
import type { DB } from "./db";
import { documentKind, onlyDigits } from "./documents";
import { DomainError } from "./errors";
import { MONTHLY_MINIMUM_CENTS, MONTHLY_MINIMUM_FREE_DAYS } from "./fees";
import { maskDocument } from "./masks";
import { cents } from "./money";
import { enqueueOutbox } from "./outbox";
import { loadPlatformSettings, platformClientFor, platformReady } from "./platform-settings";
import {
  financialEntries, organizations, platformCharges, subscriptions, whatsappCreditOrders,
  type PlatformChargeKind, type PlatformChargeStatus,
} from "./schema";
import {
  AUTOMATION_PLAN, confirmCreditOrder, createCreditOrder, grantAutomationCredits,
} from "./whatsapp-credits";

// Cobrança da plataforma ao lojista (plano de 23/12/2026, fase 3): créditos WhatsApp
// avulsos, Pacote Automação e diferença do mínimo mensal, pelo mesmo processador das
// vendas (sandbox ou produção conforme a configuração da Plataforma). Regras:
// - pedido nasce pendente, sem débito surpresa e sem crédito liberado;
// - só pagamento confirmado (webhook relido no processador) libera;
// - webhook repetido não credita duas vezes (referenceKey + lotes idempotentes);
// - falha/vencimento não libera nada, avisa o lojista e permite nova tentativa;
// - nota da plataforma é só sobre estes valores recebidos do lojista; a nota do
//   produto/serviço vendido é do lojista (ativação opcional, sem citar fornecedor).

export const PLATFORM_CHARGE_PREFIX = "plat:";
export const platformChargeReference = (chargeId: string) => `${PLATFORM_CHARGE_PREFIX}${chargeId}`;

export type PlatformChargeRow = typeof platformCharges.$inferSelect;
export type PlatformBillingDeps = { fetch?: typeof fetch; now?: Date };

const UNAVAILABLE = "A cobrança pela plataforma ainda não está disponível. Fale com o suporte.";
const DUE_DAYS = 3;

async function orgOf(db: DB, organizationId: string) {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
  if (!org) throw new DomainError("Empresa não encontrada.");
  return org;
}

async function customerOf(db: DB, organizationId: string, document: string | undefined, deps: PlatformBillingDeps): Promise<{ customer: string; asaas: ReturnType<typeof platformClientFor>; org: Awaited<ReturnType<typeof orgOf>>; now: Date }> {
  const now = deps.now ?? new Date();
  const org = await orgOf(db, organizationId);
  const settings = await loadPlatformSettings(db);
  if (!platformReady(settings)) throw new DomainError(UNAVAILABLE);
  const asaas = platformClientFor(settings, deps.fetch);
  if (org.asaasCustomerId) return { customer: org.asaasCustomerId, asaas, org, now };
  const given = documentKind(org.document) ? org.document : (document ?? "").trim();
  const kind = documentKind(given);
  if (!kind) throw new DomainError(given ? "CPF ou CNPJ inválido. Confira os números." : "Informe o CPF ou CNPJ da empresa para gerar a cobrança.");
  if (!documentKind(org.document)) await db.update(organizations).set({ document: maskDocument(given, kind) }).where(eq(organizations.id, org.id));
  const customer = await asaas.findOrCreateCustomer({
    name: org.legalName || org.tradeName, cpfCnpj: onlyDigits(given), ...customerContact(org.email, org.phone),
  });
  await db.update(organizations).set({ asaasCustomerId: customer }).where(eq(organizations.id, org.id));
  return { customer, asaas, org, now };
}

// Cria (ou reaproveita) a cobrança local e a fatura no processador. A mesma
// referenceKey nunca gera duas cobranças: clique duplo devolve a fatura existente.
async function openPlatformCharge(db: DB, input: {
  organizationId: string; kind: PlatformChargeKind; referenceKey: string;
  description: string; amountCents: number; offsetCents?: number; document?: string;
}, deps: PlatformBillingDeps): Promise<PlatformChargeRow> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new DomainError("Valor de cobrança inválido.");
  const [existing] = await db.select().from(platformCharges)
    .where(and(eq(platformCharges.organizationId, input.organizationId), eq(platformCharges.referenceKey, input.referenceKey)));
  if (existing && existing.status !== "cancelado" && existing.status !== "estornado") {
    if (existing.asaasPaymentId) return existing;
    return issueInvoice(db, existing, input.document, deps);
  }
  const now = deps.now ?? new Date();
  const org = await orgOf(db, input.organizationId);
  const row: PlatformChargeRow = {
    id: randomUUID(), organizationId: input.organizationId, kind: input.kind,
    referenceKey: input.referenceKey, description: input.description.slice(0, 500),
    amountCents: input.amountCents, offsetCents: input.offsetCents ?? 0,
    status: "pendente", asaasPaymentId: "", invoiceUrl: "",
    dueOn: shiftDays(todayIn(org.timezone, now), DUE_DAYS), paidOn: null,
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  };
  const [inserted] = await db.insert(platformCharges).values(row).onConflictDoNothing().returning();
  if (!inserted) {
    const [raced] = await db.select().from(platformCharges)
      .where(and(eq(platformCharges.organizationId, input.organizationId), eq(platformCharges.referenceKey, input.referenceKey)));
    if (raced.asaasPaymentId || raced.status === "pago") return raced;
    return issueInvoice(db, raced, input.document, deps);
  }
  return issueInvoice(db, inserted, input.document, deps);
}

async function issueInvoice(db: DB, charge: PlatformChargeRow, document: string | undefined, deps: PlatformBillingDeps): Promise<PlatformChargeRow> {
  const { customer, asaas, now } = await customerOf(db, charge.organizationId, document, deps);
  const payment = await asaas.createPayment({
    customer, billingType: "UNDEFINED", valueCents: cents(charge.amountCents),
    dueDate: charge.dueOn, description: charge.description,
    externalReference: platformChargeReference(charge.id), split: [],
  });
  const invoiceUrl = payment.invoiceUrl && isAsaasUrl(payment.invoiceUrl) ? payment.invoiceUrl : "";
  await db.update(platformCharges)
    .set({ asaasPaymentId: payment.id, invoiceUrl, updatedAt: now.toISOString() })
    .where(eq(platformCharges.id, charge.id));
  return { ...charge, asaasPaymentId: payment.id, invoiceUrl };
}

// Compra de créditos avulsos: pedido de créditos + fatura da plataforma ligados
// pela referenceKey. Crédito só entra em applyPlatformChargePayment.
export async function buyWhatsAppCredits(db: DB, organizationId: string, packageCode: string, input: { document?: string } = {}, deps: PlatformBillingDeps = {}) {
  const now = deps.now ?? new Date();
  const order = await createCreditOrder(db, organizationId, packageCode, now);
  try {
    const charge = await openPlatformCharge(db, {
      organizationId, kind: "creditos", referenceKey: `creditos:${order.id}`,
      description: `RecebeFácil créditos WhatsApp ${order.label}`, amountCents: order.amountCents,
      document: input.document,
    }, deps);
    return { orderId: order.id, charge };
  } catch (error) {
    // Sem fatura, o pedido não fica órfão cobrando crédito que nunca entra.
    await db.update(whatsappCreditOrders).set({ status: "cancelado" }).where(eq(whatsappCreditOrders.id, order.id));
    throw error;
  }
}

// Pacote Automação da competência: uma cobrança por mês; pago, libera os créditos
// do mês (sem acumular). Repetir no mesmo mês devolve a mesma fatura.
export async function buyAutomationPlan(db: DB, organizationId: string, input: { document?: string } = {}, deps: PlatformBillingDeps = {}) {
  const now = deps.now ?? new Date();
  const org = await orgOf(db, organizationId);
  const period = todayIn(org.timezone, now).slice(0, 7);
  const charge = await openPlatformCharge(db, {
    organizationId, kind: "automacao", referenceKey: `automacao:${period}`,
    description: `RecebeFácil Pacote Automação ${period}`, amountCents: AUTOMATION_PLAN.amountCents,
    document: input.document,
  }, deps);
  return { period, charge };
}

export type MonthlyMinimumClose = {
  organizationId: string; period: string; minimumCents: number;
  platformFeesCents: number; offsetCents: number; dueCents: number;
  charge: PlatformChargeRow | null; skipped: "" | "gratis" | "coberto" | "pausada";
};

// Fecha a competência: abate as taxas da plataforma já pagas nas vendas do mês e
// cobra só a diferença. Primeiros 30 dias grátis; conta pausada/cancelada sem
// cobrança; mínimo já coberto pelas vendas não gera fatura.
export async function closeMonthlyMinimum(db: DB, organizationId: string, period: string, deps: PlatformBillingDeps = {}): Promise<MonthlyMinimumClose> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new DomainError("Competência inválida.");
  const now = deps.now ?? new Date();
  const org = await orgOf(db, organizationId);
  const base = { organizationId, period, minimumCents: MONTHLY_MINIMUM_CENTS, platformFeesCents: 0, offsetCents: 0, dueCents: 0, charge: null, skipped: "" as const };
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.organizationId, organizationId));
  if (sub && sub.status === "cancelada") return { ...base, skipped: "pausada" };
  const freeUntilOn = shiftDays(org.createdAt.slice(0, 10), MONTHLY_MINIMUM_FREE_DAYS);
  // Competência que termina dentro dos 30 dias grátis não cobra nada.
  const [year, month] = period.split("-").map(Number);
  const periodEndOn = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  // Mês inteiro dentro do período grátis não cobra; mês que cruza o fim dos 30
  // dias cobra o mínimo cheio abatível (regra simples e dita antes, sem pró-rata escondido).
  if (freeUntilOn > periodEndOn) return { ...base, skipped: "gratis" };
  const nextPeriod = period.slice(5) === "12" ? `${Number(period.slice(0, 4)) + 1}-01` : `${period.slice(0, 4)}-${String(Number(period.slice(5)) + 1).padStart(2, "0")}`;
  const entries = await db.select({ platformFeeCents: financialEntries.platformFeeCents }).from(financialEntries)
    .where(and(
      eq(financialEntries.organizationId, organizationId),
      gte(financialEntries.occurredOn, `${period}-01`),
      lt(financialEntries.occurredOn, `${nextPeriod}-01`),
    ));
  const platformFeesCents = entries.reduce((sum, entry) => sum + entry.platformFeeCents, 0);
  const offsetCents = Math.min(MONTHLY_MINIMUM_CENTS, Math.max(0, platformFeesCents));
  const dueCents = MONTHLY_MINIMUM_CENTS - offsetCents;
  if (dueCents <= 0) return { ...base, platformFeesCents, offsetCents, skipped: "coberto" };
  const charge = await openPlatformCharge(db, {
    organizationId, kind: "minimo", referenceKey: `minimo:${period}`,
    description: `RecebeFácil mínimo mensal ${period} (abatido das taxas do mês)`,
    amountCents: dueCents, offsetCents,
  }, { ...deps, now });
  return { ...base, platformFeesCents, offsetCents, dueCents, charge };
}

// Fecha o mês anterior de todas as empresas (agendador). Falha numa empresa não
// trava as outras; o relatório diz exatamente o que aconteceu em cada uma.
export async function closeMonthlyMinimums(db: DB, deps: PlatformBillingDeps = {}) {
  const now = deps.now ?? new Date();
  const today = todayIn("America/Sao_Paulo", now);
  const period = today.slice(5, 7) === "01"
    ? `${Number(today.slice(0, 4)) - 1}-12`
    : `${today.slice(0, 4)}-${String(Number(today.slice(5, 7)) - 1).padStart(2, "0")}`;
  const orgs = await db.select({ id: organizations.id }).from(organizations);
  const report = { period, charged: 0, covered: 0, free: 0, paused: 0, failed: 0 };
  for (const org of orgs) {
    try {
      const close = await closeMonthlyMinimum(db, org.id, period, deps);
      if (close.charge) report.charged += 1;
      else if (close.skipped === "coberto") report.covered += 1;
      else if (close.skipped === "gratis") report.free += 1;
      else if (close.skipped === "pausada") report.paused += 1;
    } catch {
      report.failed += 1;
    }
  }
  return report;
}

// Efeito do pagamento confirmado, chamado pelo webhook já dentro da transação do
// evento. Idempotente: repetir não credita de novo nem muda o que já foi liberado.
export async function applyPlatformChargePayment(db: DB, chargeId: string, remote: AsaasPayment, now: Date): Promise<void> {
  const [charge] = await db.select().from(platformCharges).where(eq(platformCharges.id, chargeId));
  if (!charge) return;
  const stage = stageOf(remote.status);
  if (stage === "paid") {
    if (charge.status !== "pago") {
      await db.update(platformCharges)
        .set({ status: "pago", asaasPaymentId: remote.id, paidOn: remote.paidOn ?? todayIn("America/Sao_Paulo", now), updatedAt: now.toISOString() })
        .where(eq(platformCharges.id, charge.id));
    }
    if (charge.kind === "creditos") {
      const orderId = charge.referenceKey.replace(/^creditos:/, "");
      await confirmCreditOrder(db, orderId, remote.id, now);
    } else if (charge.kind === "automacao") {
      const period = charge.referenceKey.replace(/^automacao:/, "");
      await grantAutomationCredits(db, charge.organizationId, period, now);
    }
    // Mínimo pago: nada a liberar além do registro; a competência fica quitada.
    return;
  }
  if (stage === "dead" || remote.deleted) {
    const status: PlatformChargeStatus = charge.status === "pago" ? "estornado" : "cancelado";
    if (charge.status !== status) {
      await db.update(platformCharges).set({ status, updatedAt: now.toISOString() }).where(eq(platformCharges.id, charge.id));
      await enqueueOutbox(db, {
        organizationId: charge.organizationId, topic: "plataforma.cobranca.falhou", dedupeKey: `${charge.id}:${status}`,
        payload: { chargeId: charge.id, kind: charge.kind, amountCents: charge.amountCents, status }, now,
      });
    }
    return;
  }
  if (remote.status === "OVERDUE" && charge.status === "pendente") {
    await db.update(platformCharges).set({ status: "vencido", updatedAt: now.toISOString() }).where(eq(platformCharges.id, charge.id));
    await enqueueOutbox(db, {
      organizationId: charge.organizationId, topic: "plataforma.cobranca.venceu", dedupeKey: charge.id,
      payload: { chargeId: charge.id, kind: charge.kind, amountCents: charge.amountCents, invoiceUrl: charge.invoiceUrl }, now,
    });
  }
}

export async function listPlatformCharges(db: DB, organizationId: string, limit = 20): Promise<PlatformChargeRow[]> {
  return db.select().from(platformCharges)
    .where(eq(platformCharges.organizationId, organizationId))
    .orderBy(desc(platformCharges.createdAt)).limit(limit);
}
