import { and, eq, isNull } from "drizzle-orm";
import { trustedOrigin } from "./app-origin";
import { PLAN_LABEL, planPriceCents, type PlanCode } from "./billing";
import type { DB } from "./db";
import { cents, formatBRL } from "./money";
import { discountedCents } from "./offer";
import { loadPlatformSettings } from "./platform-settings";
import { members, organizations, subscriptions } from "./schema";
import { sendEmail, type MailDeps } from "./mailer";

export type WelcomeInput = { name: string; company: string; planCode: PlanCode; fullCents: number; discountPercent: number; discountMonths: number; origin: string };

const formatMoney = (value: number) => formatBRL(cents(value));
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "tudo bem";

const STEPS: Record<PlanCode, { label: string; path: string }[]> = {
  integrado: [
    { label: "Cadastre seu primeiro cliente, com WhatsApp e e-mail", path: "/clientes" },
    { label: "Crie a primeira cobrança e mande o link. O cliente paga por Pix, boleto ou cartão, e a baixa é automática", path: "/vendas/nova" },
    { label: "Conecte o WhatsApp da sua empresa para os lembretes saírem sozinhos, do seu número", path: "/configuracoes#whatsapp" },
    { label: "Acompanhe o que entrou e peça o saque quando quiser", path: "/saque" },
  ],
  gestao: [
    { label: "Cadastre seu primeiro cliente, com WhatsApp e e-mail", path: "/clientes" },
    { label: "Registre a primeira venda, à vista, parcelada ou mensal", path: "/vendas/nova" },
    { label: "Todo dia, a tela inicial mostra quem cobrar. Um toque e a mensagem sai pronta no seu WhatsApp", path: "/" },
    { label: "Seus clientes com e-mail recebem os lembretes de vencimento sozinhos", path: "/receber" },
  ],
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

// Puro, para o teste e para revisar o texto sem enviar.
export function welcomeEmail(input: WelcomeInput): { subject: string; text: string; html: string } {
  const plan = PLAN_LABEL[input.planCode];
  const price =
    input.discountPercent > 0
      ? `${formatMoney(discountedCents(input.fullCents, input.discountPercent))} por mês nas ${input.discountMonths === 1 ? "primeira mensalidade" : `${input.discountMonths} primeiras mensalidades`}, com ${input.discountPercent}% de desconto. Depois, ${formatMoney(input.fullCents)} por mês.`
      : `${formatMoney(input.fullCents)} por mês.`;
  const steps = STEPS[input.planCode].map((step) => ({ ...step, url: `${input.origin}${step.path}` }));
  const subject = `Bem-vindo ao RecebeFácil, ${firstName(input.name)}! O plano ${plan} da ${input.company} está ativo`;
  const text = [
    `Olá, ${firstName(input.name)}!`,
    "",
    `A ${input.company} agora é assinante do plano ${plan} do RecebeFácil. Obrigado pela confiança.`,
    `Seu plano: ${price} Sem fidelidade, cancele quando quiser.`,
    "",
    "Para começar com o pé direito:",
    ...steps.map((step, index) => `${index + 1}. ${step.label}: ${step.url}`),
    "",
    "Ficou com dúvida? É só responder este e-mail.",
    "",
    "Equipe RecebeFácil",
  ].join("\n");
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
<tr><td style="padding:24px 28px;border-bottom:1px solid #e2e8f0"><strong style="font-size:18px;color:#0f766e">RecebeFácil</strong></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 12px;font-size:22px">Olá, ${escapeHtml(firstName(input.name))}!</h1>
<p style="margin:0 0 12px;font-size:15px;line-height:1.5">A <strong>${escapeHtml(input.company)}</strong> agora é assinante do plano <strong>${plan}</strong>. Obrigado pela confiança.</p>
<p style="margin:0 0 20px;font-size:14px;line-height:1.5;color:#475569">Seu plano: ${escapeHtml(price)} Sem fidelidade, cancele quando quiser.</p>
<p style="margin:0 0 8px;font-size:15px;font-weight:bold">Para começar com o pé direito</p>
<ol style="margin:0 0 20px;padding-left:20px;font-size:14px;line-height:1.6">${steps.map((step) => `<li style="margin-bottom:6px"><a href="${escapeHtml(step.url)}" style="color:#0f766e">${escapeHtml(step.label)}</a></li>`).join("")}</ol>
<p style="margin:0 0 20px"><a href="${escapeHtml(input.origin)}/" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">Abrir o RecebeFácil</a></p>
<p style="margin:0;font-size:13px;color:#64748b">Ficou com dúvida? É só responder este e-mail.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}

// Uma vez por assinatura, quando a primeira mensalidade é paga. Reserva antes de enviar; se nenhum e-mail sair, libera para tentar de novo.
export async function sendWelcome(db: DB, organizationId: string, deps: { now?: Date; mail?: MailDeps; origin?: string | null } = {}): Promise<boolean> {
  const origin = deps.origin ?? trustedOrigin();
  if (!origin) return false;
  const [sub] = await db
    .update(subscriptions)
    .set({ welcomeSentAt: (deps.now ?? new Date()).toISOString() })
    .where(and(eq(subscriptions.organizationId, organizationId), isNull(subscriptions.welcomeSentAt)))
    .returning();
  if (!sub) return false;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
  const admins = await db.select().from(members).where(and(eq(members.organizationId, organizationId), eq(members.role, "administrador"), eq(members.active, true)));
  const prices = await loadPlatformSettings(db);
  let sent = 0;
  for (const admin of new Map(admins.map((row) => [row.email.toLowerCase(), row])).values()) {
    const email = welcomeEmail({ name: admin.name, company: org?.tradeName ?? "sua empresa", planCode: sub.planCode, fullCents: planPriceCents(prices, sub.planCode), discountPercent: sub.discountPercent, discountMonths: sub.discountMonths, origin });
    try {
      await sendEmail(db, { to: admin.email, ...email }, deps.mail);
      sent += 1;
    } catch {
      // Segue para o próximo administrador.
    }
  }
  if (sent === 0) await db.update(subscriptions).set({ welcomeSentAt: null }).where(eq(subscriptions.organizationId, organizationId));
  return sent > 0;
}
