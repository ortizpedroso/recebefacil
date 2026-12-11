import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { loadAccess } from "./billing";
import { formatDateBR, shiftDays, todayIn } from "./dates";
import type { DB } from "./db";
import { emailView, sendEmail, type MailDeps } from "./mailer";
import { firstName } from "./messages";
import { cents, formatBRL } from "./money";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import { loadPlatformSettings } from "./platform-settings";
import type { FollowupStage, QuoteStatus } from "./quote";
import { UNNAMED_CLIENT } from "./quotes";
import { EMAIL_PATTERN } from "./reminder-email";
import { clients, organizations, quoteFollowups, quotes } from "./schema";
import { quoteLink } from "./short-link";
import { validWhatsApp } from "./whatsapp";

// `offset` conta a partir do envio (followup_from), não do toque anterior. No máximo três toques por versão do orçamento.
export const FOLLOWUP_STAGES = [
  { stage: "lembrete", offset: 2, label: "Primeiro retorno" },
  { stage: "duvida", offset: 5, label: "Segundo retorno" },
  { stage: "ultimo", offset: 9, label: "Último retorno" },
] as const satisfies readonly { stage: FollowupStage; offset: number; label: string }[];

// Cobre o domingo sem envio e um dia de rotina parada. Passado isso, a etapa é perdida: não sai em rajada com a seguinte.
const RECOVERY_DAYS = 2;
// Teto de segurança da rotina inteira, pela reputação do SMTP.
export const MAX_EMAILS_PER_RUN = 300;

export const followupLabel = (stage: FollowupStage) => FOLLOWUP_STAGES.find((item) => item.stage === stage)!.label;
const isStage = (value: unknown): value is FollowupStage => FOLLOWUP_STAGES.some((item) => item.stage === value);

// Etapas que cabem na validade. Validade curta corta as últimas.
function stagesWithin(anchor: string, validUntil: string) {
  return FOLLOWUP_STAGES.map((item) => ({ ...item, day: shiftDays(anchor, item.offset) })).filter((item) => item.day <= validUntil);
}

// A etapa em vigor hoje: a última cuja janela (dia da etapa mais RECOVERY_DAYS) contém hoje. Etapa atrasada demais não dispara.
export function currentFollowupStage(anchor: string, validUntil: string, today: string): FollowupStage | null {
  if (today > validUntil) return null;
  const open = stagesWithin(anchor, validUntil).filter(({ day }) => day <= today && today <= shiftDays(day, RECOVERY_DAYS));
  return open.at(-1)?.stage ?? null;
}

// O próximo retorno ainda pendente, para a faixa do orçamento. `on` nunca fica no passado: etapa em recuperação mostra hoje.
export function nextFollowup(anchor: string, validUntil: string, today: string, done: readonly FollowupStage[]): { stage: FollowupStage; label: string; on: string } | null {
  if (today > validUntil) return null;
  const next = stagesWithin(anchor, validUntil).find(({ stage, day }) => !done.includes(stage) && shiftDays(day, RECOVERY_DAYS) >= today);
  return next ? { stage: next.stage, label: next.label, on: next.day < today ? today : next.day } : null;
}

export type FollowupState = "ativa" | "pausada" | "ajuste" | "vencida" | "encerrada" | "sem_retomada";
export type FollowupFacts = { status: QuoteStatus; followupFrom: string | null; followupPausedAt: string | null; adjustmentAt: string | null; validUntil: string };

// Derivado, nada gravado. Só "ativa" recebe toque.
export function followupState(quote: FollowupFacts, today: string): FollowupState {
  if (quote.status !== "enviado") return "encerrada";
  if (!quote.followupFrom) return "sem_retomada";
  if (quote.adjustmentAt) return "ajuste";
  if (quote.followupPausedAt) return "pausada";
  if (quote.validUntil < today) return "vencida";
  return "ativa";
}

export type FollowupInput = { clientName: string; company: string; code: string; totalCents: number; validUntil: string; link: string; stage: FollowupStage };

// Puro: o mesmo texto vai pelo WhatsApp e no corpo do e-mail.
export function followupMessage(input: FollowupInput): string {
  const hello = `Olá, ${firstName(input.clientName)}!`;
  if (input.stage === "lembrete") {
    return `${hello} Aqui é da ${input.company}. Passando para saber se você conseguiu ver o orçamento ${input.code}, de ${formatBRL(cents(input.totalCents))}. Se ficou alguma dúvida, é só responder. O orçamento está aqui: ${input.link}`;
  }
  if (input.stage === "duvida") {
    return `${hello} Voltando ao orçamento ${input.code} da ${input.company}. Se algum item não serve, você pode tirar os opcionais ou pedir um ajuste direto no link, e a gente revisa: ${input.link}`;
  }
  return `${hello} O orçamento ${input.code} da ${input.company} vale até ${formatDateBR(input.validUntil)}. Se ainda fizer sentido, é só aprovar pelo link: ${input.link}. Se não for o momento, tudo bem, obrigado pela atenção!`;
}

function subjectOf({ company, code, validUntil, stage }: FollowupInput): string {
  if (stage === "lembrete") return `${company}: conseguiu ver o orçamento ${code}?`;
  if (stage === "duvida") return `${company}: quer ajustar algo no orçamento ${code}?`;
  return `${company}: orçamento ${code} vale até ${formatDateBR(validUntil)}`;
}

// Puro. A resposta vai para o e-mail da empresa, não para a plataforma.
export function followupEmail(input: FollowupInput & { companyEmail: string }): { subject: string; text: string; replyTo?: string } {
  const replyTo = EMAIL_PATTERN.test(input.companyEmail.trim()) ? input.companyEmail.trim() : undefined;
  const footer = `Mensagem enviada pelo RecebeFácil em nome de ${input.company}.${replyTo ? " Para falar com a empresa ou deixar de receber estes avisos, responda este e-mail." : ""}`;
  return { subject: subjectOf(input), text: `${followupMessage(input)}\n\n--\n${footer}`, ...(replyTo ? { replyTo } : {}) };
}

type Org = typeof organizations.$inferSelect;
type Candidate = { quote: typeof quotes.$inferSelect; client: typeof clients.$inferSelect | null; stage: FollowupStage };

// Orçamentos com retomada ativa hoje e uma etapa em vigor. Cliente que pediu para não receber avisos fica de fora.
async function candidatesOf(db: DB, org: Org, today: string): Promise<Candidate[]> {
  const rows = await db
    .select({ quote: quotes, client: clients })
    .from(quotes)
    .leftJoin(clients, and(eq(clients.id, quotes.clientId), eq(clients.organizationId, quotes.organizationId)))
    .where(and(eq(quotes.organizationId, org.id), eq(quotes.status, "enviado"), isNotNull(quotes.followupFrom), isNull(quotes.followupPausedAt), isNull(quotes.adjustmentAt), gte(quotes.validUntil, today)));
  const result: Candidate[] = [];
  for (const { quote, client } of rows) {
    if (followupState(quote, today) !== "ativa" || client?.optOutReminders) continue;
    const stage = currentFollowupStage(todayIn(org.timezone, new Date(quote.followupFrom!)), quote.validUntil, today);
    if (stage) result.push({ quote, client, stage });
  }
  return result;
}

function inputOf(org: Org, { quote, client, stage }: Candidate, origin: string): FollowupInput {
  return { clientName: client?.name ?? quote.contactLabel, company: org.tradeName, code: quote.code, totalCents: quote.totalCents, validUntil: quote.validUntil, link: quoteLink(origin, quote.id), stage };
}

const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;

export type FollowupReport = { emailed: number; failed: number };
// Compatível com o RunDeps da régua de cobrança, para a rotina diária passar o mesmo objeto.
export type FollowupDeps = { now: Date; origin: string; mail?: MailDeps };

// Reserva o toque antes de enviar (índice único em quote_followups). Se o SMTP falhar, libera para a próxima rotina.
async function emailOrganization(db: DB, org: Org, today: string, deps: FollowupDeps, report: FollowupReport, budget: { left: number }) {
  for (const candidate of await candidatesOf(db, org, today)) {
    if (budget.left <= 0) return;
    const to = candidate.client?.email.trim() ?? "";
    if (!EMAIL_PATTERN.test(to)) continue;
    const id = randomUUID();
    const [claimed] = await db
      .insert(quoteFollowups)
      .values({ id, organizationId: org.id, quoteId: candidate.quote.id, revision: candidate.quote.revision, stage: candidate.stage, channel: "email", sentAt: deps.now.toISOString() })
      .onConflictDoNothing()
      .returning({ id: quoteFollowups.id });
    if (!claimed) continue;
    budget.left -= 1;
    try {
      await sendEmail(db, { to, ...followupEmail({ ...inputOf(org, candidate, deps.origin), companyEmail: org.email }) }, deps.mail);
      report.emailed += 1;
    } catch {
      report.failed += 1;
      await db.delete(quoteFollowups).where(eq(quoteFollowups.id, id));
    }
  }
}

// Rotina diária: e-mail de retomada em nome de cada empresa, no fuso dela. Não usa o WhatsApp da API nem a cota de lembretes.
export async function runQuoteFollowups(db: DB, deps: FollowupDeps): Promise<FollowupReport> {
  const report: FollowupReport = { emailed: 0, failed: 0 };
  if (!emailView(await loadPlatformSettings(db)).configured) return report;
  const budget = { left: MAX_EMAILS_PER_RUN };
  for (const org of await db.select().from(organizations)) {
    if (org.viewerKey === PUBLIC_DEMO_KEY) continue;
    let today: string;
    try {
      today = todayIn(org.timezone, deps.now);
    } catch {
      continue;
    }
    if (isSunday(today)) continue;
    const { access } = await loadAccess(db, org, deps.now);
    if (!access.canSell) continue;
    await emailOrganization(db, org, today, deps, report, budget);
  }
  return report;
}

export type FollowupQueueItem = { quoteId: string; code: string; clientName: string; whatsapp: string; stage: FollowupStage; label: string; message: string; totalCents: number };

// Fila manual de hoje: o profissional envia pelo WhatsApp dele. Some a etapa já marcada nesta versão do orçamento.
export async function quoteFollowupQueue(db: DB, org: Org, today: string, origin: string): Promise<FollowupQueueItem[]> {
  const candidates = (await candidatesOf(db, org, today)).map((candidate) => ({ candidate, whatsapp: candidate.client ? candidate.client.whatsapp : candidate.quote.contactPhone })).filter(({ whatsapp }) => validWhatsApp(whatsapp));
  if (candidates.length === 0) return [];
  const marked = await db
    .select({ quoteId: quoteFollowups.quoteId, revision: quoteFollowups.revision, stage: quoteFollowups.stage })
    .from(quoteFollowups)
    .where(and(eq(quoteFollowups.organizationId, org.id), eq(quoteFollowups.channel, "whatsapp"), inArray(quoteFollowups.quoteId, candidates.map(({ candidate }) => candidate.quote.id))));
  const done = new Set(marked.map((row) => `${row.quoteId}:${row.revision}:${row.stage}`));
  return candidates
    .filter(({ candidate: { quote, stage } }) => !done.has(`${quote.id}:${quote.revision}:${stage}`))
    .map(({ candidate, whatsapp }) => {
      const input = inputOf(org, candidate, origin);
      return { quoteId: candidate.quote.id, code: candidate.quote.code, clientName: input.clientName || UNNAMED_CLIENT, whatsapp, stage: candidate.stage, label: followupLabel(candidate.stage), message: followupMessage(input), totalCents: candidate.quote.totalCents };
    })
    .sort((a, b) => b.totalCents - a.totalCents || a.clientName.localeCompare(b.clientName));
}

// Idempotente: marcar duas vezes deixa um registro só. Vale para a versão atual do orçamento.
export async function markQuoteFollowupSent(db: DB, organizationId: string, quoteId: string, stage: FollowupStage, now: Date): Promise<void> {
  if (!isStage(stage)) return;
  const [quote] = await db.select({ revision: quotes.revision }).from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.organizationId, organizationId)));
  if (!quote) return;
  await db
    .insert(quoteFollowups)
    .values({ id: randomUUID(), organizationId, quoteId, revision: quote.revision, stage, channel: "whatsapp", sentAt: now.toISOString() })
    .onConflictDoNothing();
}

// Desfaz só a marcação manual do WhatsApp na versão atual. O e-mail que saiu fica registrado.
export async function unmarkQuoteFollowupSent(db: DB, organizationId: string, quoteId: string, stage: FollowupStage): Promise<void> {
  const [quote] = await db.select({ revision: quotes.revision }).from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.organizationId, organizationId)));
  if (!quote) return;
  await db
    .delete(quoteFollowups)
    .where(and(eq(quoteFollowups.organizationId, organizationId), eq(quoteFollowups.quoteId, quoteId), eq(quoteFollowups.revision, quote.revision), eq(quoteFollowups.stage, stage), eq(quoteFollowups.channel, "whatsapp")));
}
