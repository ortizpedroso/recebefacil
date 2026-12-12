import { and, asc, eq, isNull, ne, or } from "drizzle-orm";
import { trustedOrigin } from "./app-origin";
import { formatDateBR } from "./dates";
import type { DB } from "./db";
import { cents, formatBRL } from "./money";
import { sendEmail, type MailDeps } from "./mailer";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import { DECLINE_LABEL, LINE_LABEL, mixesKinds, paymentPlan, type LineKind } from "./quote";
import { EMAIL_PATTERN } from "./reminder-email";
import { charges, clients, organizations, quoteItems, quotes } from "./schema";
import { chargeLink, quoteLink } from "./short-link";

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
const brl = (value: number) => formatBRL(cents(value));
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "tudo bem";

export type QuoteMailInput = {
  kind: "aceite" | "confirmacao" | "quitacao";
  company: string;
  companyEmail: string;
  companyPhone: string;
  clientName: string;
  code: string;
  lines: { description: string; includes: string; kind: LineKind; quantity: number; unitCents: number }[];
  totalCents: number;
  paidCents: number;
  laterOn: string | null;
  acceptedName: string;
  acceptedOn: string;
  proof: string;
  url: string;
  payUrl?: string;
};

// O estado do dinheiro em uma frase: o que já entrou e o que falta, sem deixar dúvida sobre o combinado.
export function moneyStatement(input: Pick<QuoteMailInput, "totalCents" | "paidCents" | "laterOn">): string {
  const open = input.totalCents - input.paidCents;
  if (open <= 0) return `Pagamento concluído: ${brl(input.totalCents)}.`;
  const when = input.laterOn ? ` Combinado para ${formatDateBR(input.laterOn)}, na entrega do serviço.` : "";
  return input.paidCents > 0 ? `Já pago: ${brl(input.paidCents)}. Falta ${brl(open)}.${when}` : `Ainda não há pagamento. Falta ${brl(open)}.${when}`;
}

export function quoteMail(input: QuoteMailInput): { subject: string; text: string; html: string; replyTo?: string } {
  const open = input.totalCents - input.paidCents;
  const subject = input.kind === "aceite" ? `${input.company}: recebemos o seu aceite, ${input.code}` : input.kind === "quitacao" ? `${input.company}: pagamento concluído, ${input.code}` : open <= 0 ? `${input.company}: confirmação de contratação e pagamento, ${input.code}` : `${input.company}: confirmação da contratação ${input.code}`;
  const intro = input.kind === "aceite" ? "Recebemos o seu aceite. Obrigado por escolher a gente! Para concluir a contratação falta só o pagamento, como combinado abaixo." : input.kind === "quitacao" ? "Recebemos o pagamento final. Obrigado!" : "Obrigado por escolher a gente. Seu orçamento foi aprovado e o pagamento está registrado como abaixo.";
  const statement = moneyStatement(input);
  const proof = `Aprovado por ${input.acceptedName} em ${formatDateBR(input.acceptedOn)}. Código do aceite: ${input.proof}.`;
  const contact = [input.companyPhone, input.companyEmail].filter(Boolean).join(" · ");
  const replyTo = EMAIL_PATTERN.test(input.companyEmail.trim()) ? input.companyEmail.trim() : undefined;
  const text = [
    `Olá, ${firstName(input.clientName)}!`,
    "",
    intro,
    "",
    `Orçamento ${input.code} de ${input.company}`,
    ...input.lines.map((line) => `- ${line.description}${line.includes ? ` (${line.includes})` : ""}: ${brl(line.quantity * line.unitCents)}`),
    `Total: ${brl(input.totalCents)}`,
    "",
    statement,
    "",
    ...(input.payUrl ? [`Pagar agora: ${input.payUrl}`, ""] : []),
    `Ver o orçamento aprovado: ${input.url}`,
    "",
    proof,
    contact ? `Contato: ${contact}` : "",
    "",
    `--\nMensagem enviada pelo RecebeFácil em nome de ${input.company}.`,
  ].join("\n");
  const showKinds = mixesKinds(input.lines);
  const rows = input.lines
    .map(
      (line) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0"><strong>${escapeHtml(line.description)}</strong><br><span style="color:#64748b;font-size:13px">${[showKinds ? escapeHtml(LINE_LABEL[line.kind]) : "", line.includes ? escapeHtml(line.includes) : ""].filter(Boolean).join(" · ")}</span></td><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap">${escapeHtml(brl(line.quantity * line.unitCents))}</td></tr>`,
    )
    .join("");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:560px;margin:0 auto;padding:16px">
<h1 style="margin:0 0 12px;font-size:22px">Olá, ${escapeHtml(firstName(input.clientName))}!</h1>
<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${escapeHtml(intro)}</p>
<p style="margin:0 0 4px;font-size:13px;color:#64748b">Orçamento ${escapeHtml(input.code)} de ${escapeHtml(input.company)}</p>
<table style="width:100%;border-collapse:collapse;font-size:15px">${rows}<tr><td style="padding:10px 0"><strong>Total</strong></td><td style="padding:10px 0;text-align:right"><strong>${escapeHtml(brl(input.totalCents))}</strong></td></tr></table>
<p style="margin:12px 0;padding:12px;border-radius:8px;background:${open <= 0 ? "#ecfdf5" : "#fffbeb"};font-size:15px;line-height:1.5"><strong>${escapeHtml(statement)}</strong></p>
${input.payUrl ? `<p style="margin:0 0 12px"><a href="${escapeHtml(input.payUrl)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">Pagar agora</a></p>` : ""}<p style="margin:0 0 20px"><a href="${escapeHtml(input.url)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">Ver o orçamento aprovado</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b">${escapeHtml(proof)}</p>
${contact ? `<p style="margin:0 0 8px;font-size:13px;color:#64748b">Contato: ${escapeHtml(contact)}</p>` : ""}
<p style="margin:16px 0 0;font-size:12px;color:#94a3b8">Mensagem enviada pelo RecebeFácil em nome de ${escapeHtml(input.company)}.</p>
</div>`;
  return { subject, text, html, ...(replyTo ? { replyTo } : {}) };
}

const ACCEPT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type QuoteMailReport = { acceptances: number; confirmations: number; receipts: number; failed: number; skipped: number };

// O que o cliente já pagou desta venda. Cobrança cancelada não conta.
async function paidOf(db: DB, organizationId: string, saleId: string): Promise<number> {
  const rows = await db.select({ paid: charges.paidCents }).from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId), ne(charges.status, "cancelada")));
  return rows.reduce((sum, row) => sum + row.paid, 0);
}

// Idempotente: cada e-mail é reservado na linha do orçamento antes de sair e devolvido se o envio falhar.
// Roda no agendador, depois de aprovar e depois de um pagamento. Quem já recebeu não recebe de novo.
export async function sendQuoteMails(db: DB, deps: { now?: Date; mail?: MailDeps; origin?: string | null } = {}): Promise<QuoteMailReport> {
  const report: QuoteMailReport = { acceptances: 0, confirmations: 0, receipts: 0, failed: 0, skipped: 0 };
  const origin = deps.origin ?? trustedOrigin();
  if (!origin) return report;
  const stamp = (deps.now ?? new Date()).toISOString();
  const pending = await db
    .select({ quote: quotes, org: organizations, client: clients })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .innerJoin(clients, eq(clients.id, quotes.clientId))
    .where(and(eq(quotes.status, "aprovado"), or(isNull(quotes.acceptanceSentAt), isNull(quotes.confirmationSentAt), isNull(quotes.receiptSentAt))));
  for (const { quote, org, client } of pending) {
    if (!quote.saleId || org.viewerKey === PUBLIC_DEMO_KEY) continue;
    const paid = await paidOf(db, org.id, quote.saleId);
    let plan;
    try {
      plan = paymentPlan(quote.paymentKind, quote.totalCents, quote.decidedAt?.slice(0, 10) ?? stamp.slice(0, 10), quote.serviceStart, quote.serviceEnd);
    } catch {
      continue;
    }
    const confirm = quote.confirmationSentAt === null && paid >= plan.dueNowCents;
    const settle = quote.receiptSentAt === null && paid >= quote.totalCents;
    // Aprovou e ainda há o que pagar agora: o aceite é confirmado na hora, sem esperar o pagamento.
    // Só vale para aprovação recente: o que foi aprovado há semanas, e ainda sem pagamento, não ganha um aceite atrasado.
    const recent = (quote.decidedAt ?? "") >= new Date(Date.parse(stamp) - ACCEPT_WINDOW_MS).toISOString();
    const accept = quote.acceptanceSentAt === null && quote.confirmationSentAt === null && !confirm && !settle && recent;
    if (!confirm && !settle && !accept) continue;
    if (!EMAIL_PATTERN.test(client.email.trim())) {
      report.skipped += 1;
      continue;
    }
    // Pagou tudo de uma vez: um e-mail só, que já é a confirmação e o comprovante.
    const columns = accept ? { acceptanceSentAt: stamp } : confirm && settle ? { confirmationSentAt: stamp, receiptSentAt: stamp } : confirm ? { confirmationSentAt: stamp } : { receiptSentAt: stamp };
    const guard = accept ? isNull(quotes.acceptanceSentAt) : confirm ? isNull(quotes.confirmationSentAt) : isNull(quotes.receiptSentAt);
    const [claimed] = await db.update(quotes).set(columns).where(and(eq(quotes.id, quote.id), guard)).returning({ id: quotes.id });
    if (!claimed) continue;
    const lines = (await db.select().from(quoteItems).where(and(eq(quoteItems.organizationId, org.id), eq(quoteItems.quoteId, quote.id), eq(quoteItems.chosen, true)))).sort((a, b) => a.position - b.position);
    let payUrl: string | undefined;
    if (accept) {
      const [first] = await db.select({ id: charges.id }).from(charges).where(and(eq(charges.organizationId, org.id), eq(charges.saleId, quote.saleId), ne(charges.status, "cancelada"))).orderBy(asc(charges.dueOn), asc(charges.amountCents));
      if (first) payUrl = chargeLink(origin, first.id);
    }
    const email = quoteMail({
      kind: accept ? "aceite" : confirm ? "confirmacao" : "quitacao",
      company: org.tradeName,
      companyEmail: org.email,
      companyPhone: org.phone,
      clientName: client.name,
      code: quote.code,
      lines,
      totalCents: quote.totalCents,
      paidCents: paid,
      laterOn: plan.dueLaterOn,
      acceptedName: quote.acceptedName,
      acceptedOn: (quote.decidedAt ?? stamp).slice(0, 10),
      proof: quote.acceptedHash.slice(0, 12).toUpperCase(),
      url: quoteLink(origin, quote.id),
      ...(payUrl ? { payUrl } : {}),
    });
    try {
      await sendEmail(db, { to: client.email.trim(), ...email }, deps.mail);
      if (accept) report.acceptances += 1;
      if (confirm) report.confirmations += 1;
      if (settle) report.receipts += 1;
    } catch {
      const undo = accept ? { acceptanceSentAt: null } : confirm && settle ? { confirmationSentAt: null, receiptSentAt: null } : confirm ? { confirmationSentAt: null } : { receiptSentAt: null };
      await db.update(quotes).set(undo).where(eq(quotes.id, quote.id));
      report.failed += 1;
    }
  }
  return report;
}

// Avisa o profissional, no e-mail da empresa, que o cliente pediu um ajuste. É um aviso: se falhar, o pedido já está salvo e aparece no painel.
export async function notifyAdjustment(db: DB, quoteId: string, deps: { mail?: MailDeps; origin?: string | null } = {}): Promise<"sent" | "skipped"> {
  const origin = deps.origin ?? trustedOrigin();
  const [found] = await db
    .select({ quote: quotes, org: organizations, client: clients.name })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .leftJoin(clients, eq(clients.id, quotes.clientId))
    .where(eq(quotes.id, quoteId));
  if (!origin || !found || !found.quote.adjustmentAt || found.org.viewerKey === PUBLIC_DEMO_KEY) return "skipped";
  const to = found.org.email.trim();
  if (!EMAIL_PATTERN.test(to)) return "skipped";
  const who = found.client ?? (found.quote.contactLabel || "Um cliente");
  const text = [`${who} pediu um ajuste no orçamento ${found.quote.code}.`, "", found.quote.adjustmentNote, "", `Revise e reenvie por aqui, o link do cliente continua o mesmo: ${origin}/orcamentos/${found.quote.id}`].join("\n");
  await sendEmail(db, { to, subject: `Pedido de ajuste no orçamento ${found.quote.code}`, text }, deps.mail);
  return "sent";
}

// Avisa o profissional, no e-mail da empresa, que o cliente recusou. É um aviso: se falhar, a recusa já está salva e aparece no painel.
export async function notifyDecline(db: DB, quoteId: string, deps: { mail?: MailDeps; origin?: string | null } = {}): Promise<"sent" | "skipped"> {
  const origin = deps.origin ?? trustedOrigin();
  const [found] = await db
    .select({ quote: quotes, org: organizations, client: clients.name })
    .from(quotes)
    .innerJoin(organizations, eq(organizations.id, quotes.organizationId))
    .leftJoin(clients, eq(clients.id, quotes.clientId))
    .where(eq(quotes.id, quoteId));
  if (!origin || !found || found.quote.status !== "recusado" || found.org.viewerKey === PUBLIC_DEMO_KEY) return "skipped";
  const to = found.org.email.trim();
  if (!EMAIL_PATTERN.test(to)) return "skipped";
  const who = found.client ?? (found.quote.contactLabel || "Um cliente");
  const reason = found.quote.declineReason ? DECLINE_LABEL[found.quote.declineReason] : "não informado";
  const text = [`${who} recusou o orçamento ${found.quote.code}.`, `Motivo: ${reason}.`, ...(found.quote.declineNote ? ["", found.quote.declineNote] : []), "", `Ver o orçamento: ${origin}/orcamentos/${found.quote.id}`].join("\n");
  await sendEmail(db, { to, subject: `Orçamento ${found.quote.code} recusado`, text }, deps.mail);
  return "sent";
}
