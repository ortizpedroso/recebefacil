import { and, eq } from "drizzle-orm";
import { formatDateBR } from "./dates";
import type { DB } from "./db";
import { sendEmail, type MailDeps } from "./mailer";
import { cents, formatBRL } from "./money";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import { enqueueOutbox, processOutbox, type OutboxEvent, type OutboxReport } from "./outbox";
import { EMAIL_PATTERN } from "./reminder-email";
import { charges, clients, financialEntries, organizations, payments, quotes, sales } from "./schema";
import { decryptSecret } from "./crypto";
import { signWebhook } from "./catalog-fatia2";
import { enqueueMetaPurchase, sendMetaPurchase, META_PURCHASE_TOPIC } from "./pixel";
import { SCOPE_POLICY } from "./transparency";

// Confirmação de pagamento por e-mail próprio (spec v2): o evento
// pagamento.recebido nasce na transação do dinheiro; este consumidor abre um
// evento filho por destinatário. Assim, se o SMTP falhar para o lojista, o
// retry não reenvia a confirmação que o comprador já recebeu — e vice-versa.

export const PAYMENT_RECEIVED_TOPIC = "pagamento.recebido";
export const PAYMENT_BUYER_EMAIL_TOPIC = "email.pagamento.comprador";
export const PAYMENT_MERCHANT_EMAIL_TOPIC = "email.pagamento.lojista";
export const SALE_WEBHOOK_TOPIC = "webhook.venda.paga";
const TOPICS = [PAYMENT_RECEIVED_TOPIC, PAYMENT_BUYER_EMAIL_TOPIC, PAYMENT_MERCHANT_EMAIL_TOPIC, SALE_WEBHOOK_TOPIC, META_PURCHASE_TOPIC];

type PaymentEmailData = {
  company: string;
  companyEmail: string;
  companyPhone: string;
  clientName: string;
  chargeCode: string;
  amountCents: number;
  feeCents: number;
  method: string;
  paidOn: string;
  remainingCents: number;
  processorFeeCents: number;
  platformFeeCents: number;
  netCents: number;
  availableOn: string;
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
const brl = (value: number) => formatBRL(cents(value));
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "tudo bem";
const replyToOf = (email: string) => (EMAIL_PATTERN.test(email.trim()) ? email.trim() : undefined);

function shell(title: string, paragraphs: string[], footer: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:560px;margin:0 auto;padding:16px">
<h1 style="margin:0 0 16px;font-size:22px">${escapeHtml(title)}</h1>
${paragraphs.map((paragraph) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${escapeHtml(paragraph)}</p>`).join("\n")}
<p style="margin:20px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(footer)}</p>
</div>`;
}

// Comprador: confirmação com a marca do lojista, sem expor as taxas dele.
export function buyerPaymentEmail(data: PaymentEmailData): { subject: string; text: string; html: string; replyTo?: string } {
  const totalPaid = data.amountCents + data.feeCents;
  const remaining = data.remainingCents > 0 ? ` Ainda falta ${brl(data.remainingCents)} desta cobrança.` : " Esta cobrança está quitada.";
  const contact = [data.companyPhone, data.companyEmail].filter(Boolean).join(" · ");
  const lines = [
    `Olá, ${firstName(data.clientName)}!`,
    "",
    `Recebemos seu pagamento de ${brl(totalPaid)} para ${data.company}.`,
    `Cobrança ${data.chargeCode} · ${data.method} · ${formatDateBR(data.paidOn)}.${remaining}`,
    ...(contact ? ["", `Contato: ${contact}`] : []),
    "",
    SCOPE_POLICY.buyer,
    "",
    "--",
    `Mensagem enviada pelo RecebeFácil em nome de ${data.company}.`,
  ];
  const replyTo = replyToOf(data.companyEmail);
  return {
    subject: `${data.company}: pagamento confirmado, ${data.chargeCode}`,
    text: lines.join("\n"),
    html: shell(
      "Pagamento confirmado",
      [
        `Olá, ${firstName(data.clientName)}! Recebemos seu pagamento de ${brl(totalPaid)} para ${data.company}.`,
        `Cobrança ${data.chargeCode} · ${data.method} · ${formatDateBR(data.paidOn)}.${remaining}`,
        ...(contact ? [`Contato: ${contact}`] : []),
        SCOPE_POLICY.buyer,
      ],
      `Mensagem enviada pelo RecebeFácil em nome de ${data.company}.`,
    ),
    ...(replyTo ? { replyTo } : {}),
  };
}

// Lojista: quanto entrou, quanto foi descontado e quando o líquido fica
// disponível — os mesmos números do registro financeiro, sem letra pequena.
export function merchantPaymentEmail(data: PaymentEmailData): { subject: string; text: string; html: string } {
  const gross = data.amountCents + data.feeCents;
  const available = data.availableOn <= data.paidOn ? "disponível após confirmação do meio, sujeito a KYC/risco/disputa" : `disponível em ${formatDateBR(data.availableOn)}`;
  const lines = [
    `Você recebeu ${brl(gross)} de ${data.clientName}.`,
    "",
    `Cobrança ${data.chargeCode} · ${data.method} · ${formatDateBR(data.paidOn)}`,
    `Taxa de processamento: ${brl(data.processorFeeCents)}`,
    `Taxa da plataforma: ${brl(data.platformFeeCents)}`,
    `Líquido: ${brl(data.netCents)}, ${available}.`,
    ...(data.remainingCents > 0 ? [`Ainda falta ${brl(data.remainingCents)} desta cobrança.`] : ["Cobrança quitada."]),
    "",
    SCOPE_POLICY.paymentOnly,
    SCOPE_POLICY.refundCosts,
    "",
    "--",
    "Mensagem automática do RecebeFácil. Os mesmos valores estão no seu extrato.",
  ];
  return {
    subject: `Você recebeu ${brl(gross)} — líquido ${brl(data.netCents)}`,
    text: lines.join("\n"),
    html: shell(
      `Você recebeu ${brl(gross)}`,
      [
        `${data.clientName} pagou a cobrança ${data.chargeCode} (${data.method}, ${formatDateBR(data.paidOn)}).`,
        `Taxa de processamento: ${brl(data.processorFeeCents)}. Taxa da plataforma: ${brl(data.platformFeeCents)}.`,
        `Líquido: ${brl(data.netCents)}, ${available}.`,
        data.remainingCents > 0 ? `Ainda falta ${brl(data.remainingCents)} desta cobrança.` : "Cobrança quitada.",
      ],
      "Mensagem automática do RecebeFácil. Os mesmos valores estão no seu extrato.",
    ),
  };
}

type Payload = { paymentId?: unknown; chargeId?: unknown };

async function loadPaymentEmail(db: DB, event: OutboxEvent) {
  let payload: Payload;
  try {
    payload = JSON.parse(event.payload) as Payload;
  } catch {
    throw new Error("Evento de pagamento com conteúdo inválido.");
  }
  const paymentId = typeof payload.paymentId === "string" ? payload.paymentId : "";
  const chargeId = typeof payload.chargeId === "string" ? payload.chargeId : "";
  if (!paymentId || !chargeId) throw new Error("Evento de pagamento sem pagamento ou cobrança.");

  const [found] = await db
    .select({ payment: payments, charge: charges, client: clients, org: organizations })
    .from(payments)
    .innerJoin(charges, eq(charges.id, payments.chargeId))
    .innerJoin(clients, eq(clients.id, charges.clientId))
    .innerJoin(organizations, eq(organizations.id, payments.organizationId))
    .where(
      and(
        eq(payments.organizationId, event.organizationId),
        eq(payments.id, paymentId),
        eq(charges.id, chargeId),
        eq(charges.organizationId, event.organizationId),
        eq(clients.organizationId, event.organizationId),
      ),
    );
  if (!found) throw new Error("Pagamento do evento não encontrado.");
  if (found.org.viewerKey === PUBLIC_DEMO_KEY || found.payment.reversedAt) return null;

  const [entry] = await db
    .select()
    .from(financialEntries)
    .where(
      and(
        eq(financialEntries.organizationId, event.organizationId),
        eq(financialEntries.paymentId, paymentId),
        eq(financialEntries.kind, "recebimento"),
      ),
    );
  const data: PaymentEmailData = {
    company: found.org.tradeName,
    companyEmail: found.org.email,
    companyPhone: found.org.phone,
    clientName: found.client.name,
    chargeCode: found.charge.code,
    amountCents: found.payment.amountCents,
    feeCents: found.payment.feeCents,
    method: found.payment.method,
    paidOn: found.payment.paidOn,
    remainingCents: Math.max(0, found.charge.amountCents - found.charge.paidCents),
    processorFeeCents: entry?.processorFeeCents ?? 0,
    platformFeeCents: entry?.platformFeeCents ?? 0,
    netCents: entry?.netCents ?? found.payment.amountCents + found.payment.feeCents,
    availableOn: entry?.availableOn ?? found.payment.paidOn,
  };
  return { ...found, data, paymentId, chargeId };
}

async function openRecipientEvents(db: DB, event: OutboxEvent, now?: Date): Promise<void> {
  const found = await loadPaymentEmail(db, event);
  if (!found) return;
  const payload = { paymentId: found.paymentId, chargeId: found.chargeId };
  // Orçamento aprovado já tem confirmação própria (quote-notify); aqui o
  // comprador não recebe duas confirmações do mesmo pagamento.
  const [quote] = found.charge.saleId
    ? await db
        .select({ id: quotes.id })
        .from(quotes)
        .where(and(eq(quotes.organizationId, event.organizationId), eq(quotes.saleId, found.charge.saleId)))
    : [];
  if (!quote && EMAIL_PATTERN.test(found.client.email.trim())) {
    await enqueueOutbox(db, {
      organizationId: event.organizationId,
      topic: PAYMENT_BUYER_EMAIL_TOPIC,
      dedupeKey: found.paymentId,
      payload,
      now,
      availableAt: now,
    });
  }
  if (found.org.saleWebhookUrl) await enqueueOutbox(db, { organizationId: event.organizationId, topic: SALE_WEBHOOK_TOPIC, dedupeKey: found.paymentId, payload, now, availableAt: now });
  await enqueueMetaPurchase(db, event.organizationId, found.paymentId, found.chargeId, now);
  if (EMAIL_PATTERN.test(found.org.email.trim())) {
    await enqueueOutbox(db, {
      organizationId: event.organizationId,
      topic: PAYMENT_MERCHANT_EMAIL_TOPIC,
      dedupeKey: found.paymentId,
      payload,
      now,
      availableAt: now,
    });
  }
}

async function sendRecipientEmail(db: DB, event: OutboxEvent, deps: { mail?: MailDeps }): Promise<void> {
  const found = await loadPaymentEmail(db, event);
  if (!found) return;
  if (event.topic === PAYMENT_BUYER_EMAIL_TOPIC) {
    const to = found.client.email.trim();
    if (!EMAIL_PATTERN.test(to)) return;
    await sendEmail(db, { to, ...buyerPaymentEmail(found.data) }, deps.mail);
    return;
  }
  const to = found.org.email.trim();
  if (!EMAIL_PATTERN.test(to)) return;
  await sendEmail(db, { to, ...merchantPaymentEmail(found.data) }, deps.mail);
}

async function sendSaleWebhook(db: DB, event: OutboxEvent, fetchFn: typeof fetch = fetch): Promise<void> {
  const found = await loadPaymentEmail(db, event);
  if (!found || !found.org.saleWebhookUrl) return;
  const [sale] = found.charge.saleId ? await db.select().from(sales).where(and(eq(sales.organizationId, event.organizationId), eq(sales.id, found.charge.saleId))) : [];
  const body = JSON.stringify({ event: "pagamento.confirmado", paymentId: found.paymentId, chargeId: found.chargeId, saleId: found.charge.saleId, amountCents: found.data.amountCents + found.data.feeCents, netCents: found.data.netCents, method: found.data.method, paidOn: found.data.paidOn, offerId: sale?.offerId ?? "", couponCode: sale?.couponCode ?? "", utm: sale ? JSON.parse(sale.utm || "{}") : {} });
  const secret = found.org.saleWebhookSecretEnc ? decryptSecret(found.org.saleWebhookSecretEnc) : "";
  const response = await fetchFn(found.org.saleWebhookUrl, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-recebefacil-signature": signWebhook(secret, body) } : {}) }, body });
  if (!response.ok) throw new Error(`Webhook do lojista respondeu ${response.status}.`);
}
export type PaymentEmailReport = OutboxReport & { rounds: number };

// Processa só os tópicos deste consumidor. Rodadas repetidas pegam os eventos
// filhos recém-abertos na mesma chamada; falha de SMTP volta para a fila com
// espera e, no limite, aparece na fila de mortos com o motivo.
export async function processPaymentEmails(
  db: DB,
  deps: { now?: Date; mail?: MailDeps; limit?: number; fetch?: typeof fetch } = {},
): Promise<PaymentEmailReport> {
  const total: PaymentEmailReport = { claimed: 0, done: 0, retried: 0, dead: 0, rounds: 0 };
  const handlers = {
    [PAYMENT_RECEIVED_TOPIC]: (event: OutboxEvent) => openRecipientEvents(db, event, deps.now),
    [PAYMENT_BUYER_EMAIL_TOPIC]: (event: OutboxEvent) => sendRecipientEmail(db, event, deps),
    [PAYMENT_MERCHANT_EMAIL_TOPIC]: (event: OutboxEvent) => sendRecipientEmail(db, event, deps),
    [SALE_WEBHOOK_TOPIC]: (event: OutboxEvent) => sendSaleWebhook(db, event, deps.fetch),
    [META_PURCHASE_TOPIC]: (event: OutboxEvent) => sendMetaPurchase(db, event, deps.fetch, deps.now),
  };
  for (let round = 0; round < 3; round += 1) {
    const report = await processOutbox(db, handlers, { now: deps.now, limit: deps.limit, topics: TOPICS });
    total.claimed += report.claimed;
    total.done += report.done;
    total.retried += report.retried;
    total.dead += report.dead;
    total.rounds += 1;
    if (report.claimed === 0) break;
  }
  return total;
}
