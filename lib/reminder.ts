import { randomUUID } from "node:crypto";
import { and, count, eq, gte, inArray, isNotNull, isNull, lte, ne, notInArray } from "drizzle-orm";
import { daysLate, shiftDays, todayIn } from "./dates";
import { canReceiveOnlineNow, loadAccess } from "./billing";
import type { DB } from "./db";
import { chargeTitle } from "./labels";
import { lateCharges, type LateSettings } from "./late";
import { collectionMessage } from "./messages";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import { EMAIL_PATTERN, reminderEmail } from "./reminder-email";
import { charges, clients, emailReminders, organizations, reminderLog, sales, type ReminderStage, type ReminderStatus, type ReminderVia } from "./schema";
import { signToken } from "./secret";
import { isOpen } from "./status";
import { emailView, sendEmail } from "./mailer";
import { loadPlatformSettings } from "./platform-settings";
import { MAX_ATTEMPTS, NOT_CONFIGURED, platformCredentials, sendWhatsAppWith, validWhatsApp, type WhatsAppCredentials } from "./whatsapp";
import { storeCredentials } from "./whatsapp-connect";

export type ReminderReport = { generated: number; sent: number; failed: number; emailed: number };
export type ReminderRow = { chargeId: string; stage: ReminderStage; status: ReminderStatus; attempts: number; messageId: string | null };
export type RunDeps = { now: Date; origin: string; fetch: typeof fetch; mail?: Parameters<typeof sendEmail>[2] };

// Lembretes automáticos pelo número da plataforma, por empresa e por mês. O número do próprio lojista não tem cota: ele paga a Meta.
export const PLATFORM_MONTHLY_QUOTA = 150;

// `offset` é o dia da etapa em relação ao vencimento. `until` é o dia (também em relação ao vencimento) em que as
// novas tentativas dessa etapa deixam de fazer sentido, porque a etapa seguinte já assumiu.
export const STAGES: readonly { stage: ReminderStage; offset: number; until: number; label: string }[] = [
  { stage: "antes", offset: -3, until: 0, label: "Lembrete antes do vencimento" },
  { stage: "no_dia", offset: 0, until: 2, label: "Vence hoje" },
  { stage: "depois", offset: 2, until: 7, label: "Atrasado" },
  { stage: "atraso_7", offset: 7, until: 15, label: "Atrasado há uma semana" },
  { stage: "atraso_15", offset: 15, until: 22, label: "Atrasado há duas semanas" },
];
const STAGE_RANK = Object.fromEntries(STAGES.map(({ stage }, rank) => [stage, rank])) as Record<ReminderStage, number>;
const DELIVERED: ReadonlySet<ReminderStatus> = new Set(["enviado", "entregue", "lido"]);
// Se a rotina não rodou no dia da etapa, ela ainda recupera no dia seguinte.
const RECOVERY_DAYS = 1;
// Cobranças mais antigas que isto já não têm etapa nem tentativa pendente.
const LOOKBACK_DAYS = 22;
const LOOKAHEAD_DAYS = 3;

export async function listReminders(db: DB, organizationId: string): Promise<ReminderRow[]> {
  const rows = await db.select().from(reminderLog).where(eq(reminderLog.organizationId, organizationId));
  return rows
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || a.id.localeCompare(b.id))
    .map((row) => ({ chargeId: row.chargeId, stage: row.stage, status: row.status, attempts: row.attempts, messageId: row.messageId }));
}

type Org = typeof organizations.$inferSelect;
type Candidate = {
  charge: typeof charges.$inferSelect;
  client: typeof clients.$inferSelect;
};

// Cobrança aberta, de cliente sem opt-out, que não nasceu do link de produto.
async function openCandidates(db: DB, org: Org, today: string): Promise<Candidate[]> {
  const rows = await db
    .select({ charge: charges, client: clients, source: sales.source })
    .from(charges)
    .innerJoin(clients, and(eq(clients.id, charges.clientId), eq(clients.organizationId, charges.organizationId)))
    .leftJoin(sales, and(eq(sales.id, charges.saleId), eq(sales.organizationId, charges.organizationId)))
    .where(
      and(
        eq(charges.organizationId, org.id),
        ne(charges.status, "cancelada"),
        gte(charges.dueOn, shiftDays(today, -LOOKBACK_DAYS)),
        lte(charges.dueOn, shiftDays(today, LOOKAHEAD_DAYS)),
        eq(clients.optOutReminders, false),
      ),
    );
  return rows.filter((row) => isOpen(row.charge) && row.source !== "link").map(({ charge, client }) => ({ charge, client }));
}

async function candidatesOf(db: DB, org: Org, today: string): Promise<Candidate[]> {
  return (await openCandidates(db, org, today)).filter((candidate) => validWhatsApp(candidate.client.whatsapp));
}

// O texto sai com o total do dia do envio: principal em aberto mais multa e juros de mora até hoje.
// Quanto mais tempo de atraso, mais a mensagem abre espaço para conversar em vez de só repetir o link.
const CLOSING: Partial<Record<ReminderStage, string>> = {
  atraso_7: " Se estiver com alguma dificuldade, me conta que a gente combina algo que caiba.",
  atraso_15: " Quero resolver com você da melhor forma. Posso te passar uma condição para quitar?",
};

export type ReminderInput = {
  clientName: string;
  company: string;
  title: string;
  dueOn: string;
  openCents: number;
  today: string;
  late: LateSettings;
  link: string;
  stage?: ReminderStage;
};

// Puro, para a página de venda mostrar exatamente a mensagem que o lojista manda.
export function reminderText(input: ReminderInput): string {
  const fees = lateCharges(input.openCents, input.dueOn, input.today, input.late);
  return (
    collectionMessage({
      clientName: input.clientName,
      company: input.company,
      title: input.title,
      dueOn: input.dueOn,
      openCents: input.openCents + fees.fineCents + fees.interestCents,
      late: Math.max(0, daysLate(input.dueOn, input.today)),
      link: input.link,
    }) + (input.stage ? (CLOSING[input.stage] ?? "") : "")
  );
}

function bodyOf(org: Org, candidate: Candidate, today: string, origin: string, stage?: ReminderStage): string {
  const { charge, client } = candidate;
  return reminderText({
    clientName: client.name,
    company: org.tradeName,
    title: chargeTitle(charge),
    dueOn: charge.dueOn,
    openCents: charge.amountCents - charge.paidCents,
    today,
    late: org,
    link: `${origin}/pagar/${signToken(charge.id)}`,
    stage,
  });
}

type Sender = () => { credentials: WhatsAppCredentials; via: ReminderVia } | null;

async function attempt(db: DB, reminder: typeof reminderLog.$inferSelect, body: string, to: string, sender: Sender, deps: RunDeps, report: ReminderReport) {
  const at = deps.now.toISOString();
  // Reserva a tentativa antes de enviar: duas rotinas ao mesmo tempo não enviam o mesmo lembrete duas vezes.
  const claimed = await db
    .update(reminderLog)
    .set({ attempts: reminder.attempts + 1, updatedAt: at })
    .where(and(eq(reminderLog.id, reminder.id), eq(reminderLog.status, "pendente"), eq(reminderLog.attempts, reminder.attempts)))
    .returning({ id: reminderLog.id });
  if (claimed.length === 0) return;
  const chosen = sender();
  const result = chosen ? await sendWhatsAppWith(chosen.credentials, { to, body }, { fetch: deps.fetch }) : ({ ok: false, error: NOT_CONFIGURED } as const);
  if (result.ok) {
    await db.update(reminderLog).set({ status: "enviado", messageId: result.messageId, error: "", via: chosen?.via ?? "", updatedAt: at }).where(eq(reminderLog.id, reminder.id));
    report.sent += 1;
    return;
  }
  report.failed += 1;
  if (result.error === NOT_CONFIGURED) {
    // Não é falha do cliente nem da Meta: não queima tentativa e continua "pendente". Quando houver número para enviar (o da
    // plataforma configurado, cota livre ou o do lojista conectado), a próxima rotina envia a etapa enquanto ela estiver na janela.
    // "falhou" é terminal e fica só para tentativas esgotadas. Enquanto isso, a etapa segue na fila de um toque.
    await db.update(reminderLog).set({ status: "pendente", attempts: reminder.attempts, error: result.error, updatedAt: at }).where(eq(reminderLog.id, reminder.id));
    return;
  }
  const attempts = reminder.attempts + 1;
  await db
    .update(reminderLog)
    .set({ status: attempts >= MAX_ATTEMPTS ? "falhou" : "pendente", error: result.error, updatedAt: at })
    .where(eq(reminderLog.id, reminder.id));
}

async function remindOrganization(db: DB, org: Org, deps: RunDeps, report: ReminderReport) {
  // A demonstração pública não assina nada e nunca recebe lembrete. Plano bloqueado também não.
  if (org.viewerKey === PUBLIC_DEMO_KEY) return;
  const { access, today } = await loadAccess(db, org, deps.now);
  if (!access.canSell) return;
  await emailOrganization(db, org, today, deps, report);
  const candidates = await candidatesOf(db, org, today);
  if (candidates.length === 0) return;
  const sender = await senderFor(db, org, today, deps);
  const existing = await db
    .select()
    .from(reminderLog)
    .where(and(eq(reminderLog.organizationId, org.id), inArray(reminderLog.chargeId, candidates.map((candidate) => candidate.charge.id))));
  const known = new Map(existing.map((row) => [`${row.chargeId}:${row.stage}`, row]));

  for (const candidate of candidates) {
    const { charge, client } = candidate;
    for (const { stage, offset, until } of STAGES) {
      const stageDay = shiftDays(charge.dueOn, offset);
      let reminder = known.get(`${charge.id}:${stage}`);
      if (!reminder) {
        if (today < stageDay || today > shiftDays(stageDay, RECOVERY_DAYS)) continue;
        const at = deps.now.toISOString();
        const [created] = await db
          .insert(reminderLog)
          .values({ id: randomUUID(), organizationId: org.id, chargeId: charge.id, stage, createdAt: at, updatedAt: at })
          .onConflictDoNothing()
          .returning();
        if (!created) continue;
        report.generated += 1;
        reminder = created;
      } else if (reminder.status !== "pendente" || reminder.attempts >= MAX_ATTEMPTS || today < stageDay || today >= shiftDays(charge.dueOn, until)) {
        continue;
      }
      await attempt(db, reminder, bodyOf(org, candidate, today, deps.origin, stage), client.whatsapp, sender, deps, report);
    }
  }
}

// Primeiro o número do próprio lojista, recurso de quem recebe online (Integrado, teste grátis e cortesia). Depois o da
// plataforma, para qualquer plano, até a cota do mês. Sem nenhum, o lembrete fica na fila de um toque.
async function senderFor(db: DB, org: Org, today: string, deps: RunDeps): Promise<Sender> {
  const store = (await canReceiveOnlineNow(db, org, deps.now)) ? await storeCredentials(db, org.id, { fetch: deps.fetch, now: deps.now }) : null;
  if (store) return () => ({ credentials: store, via: "loja" });
  const platform = await platformCredentials(db);
  if (!platform) return () => null;
  const [used] = await db
    .select({ total: count() })
    .from(reminderLog)
    .where(and(eq(reminderLog.organizationId, org.id), eq(reminderLog.via, "plataforma"), isNotNull(reminderLog.messageId), gte(reminderLog.updatedAt, `${today.slice(0, 7)}-01`)));
  let left = PLATFORM_MONTHLY_QUOTA - Number(used?.total ?? 0);
  return () => {
    if (left <= 0) return null;
    left -= 1;
    return { credentials: platform, via: "plataforma" };
  };
}

// E-mail da régua, de graça para todos os planos. Cobrança que já tem pagamento no Asaas fica de fora: o Asaas já manda o e-mail dele.
// Reserva a etapa antes de enviar (índice único). Se o envio falhar, libera para a próxima rotina tentar de novo.
async function emailOrganization(db: DB, org: Org, today: string, deps: RunDeps, report: ReminderReport) {
  if (!emailView(await loadPlatformSettings(db)).configured) return;
  const candidates = (await openCandidates(db, org, today)).filter(({ charge, client }) => !charge.asaasPaymentId && EMAIL_PATTERN.test(client.email.trim()));
  for (const candidate of candidates) {
    for (const { stage, offset } of STAGES) {
      const stageDay = shiftDays(candidate.charge.dueOn, offset);
      if (today < stageDay || today > shiftDays(stageDay, RECOVERY_DAYS)) continue;
      const id = randomUUID();
      const [claimed] = await db.insert(emailReminders).values({ id, organizationId: org.id, chargeId: candidate.charge.id, stage, sentAt: deps.now.toISOString() }).onConflictDoNothing().returning({ id: emailReminders.id });
      if (!claimed) continue;
      const email = reminderEmail({ company: org.tradeName, companyEmail: org.email, stage, dueOn: candidate.charge.dueOn, today, title: chargeTitle(candidate.charge), body: bodyOf(org, candidate, today, deps.origin, stage) });
      try {
        await sendEmail(db, { to: candidate.client.email.trim(), ...email }, deps.mail);
        report.emailed += 1;
      } catch {
        await db.delete(emailReminders).where(eq(emailReminders.id, id));
      }
    }
  }
}

// Varre cada organização no fuso dela, gera os lembretes devidos (um por cobrança e etapa) e envia cada um pelo WhatsApp.
export async function runReminders(db: DB, deps: RunDeps): Promise<ReminderReport> {
  const report: ReminderReport = { generated: 0, sent: 0, failed: 0, emailed: 0 };
  for (const org of await db.select().from(organizations)) {
    // `todayIn` falha com fuso inválido: uma organização com cadastro ruim não derruba as demais.
    try {
      todayIn(org.timezone, deps.now);
    } catch {
      continue;
    }
    await remindOrganization(db, org, deps, report);
  }
  return report;
}

export type QueueItem = {
  chargeId: string;
  clientId: string;
  clientName: string;
  whatsapp: string;
  stage: ReminderStage;
  label: string;
  dueOn: string;
  message: string;
};

// A etapa em vigor hoje: a última que já começou e cuja janela ainda não fechou.
export function currentStage(dueOn: string, today: string): ReminderStage | null {
  const open = STAGES.filter(({ offset, until }) => today >= shiftDays(dueOn, offset) && today < shiftDays(dueOn, until));
  return open.at(-1)?.stage ?? null;
}

// Fila de hoje: o lojista envia pelo WhatsApp dele, sem custo de API. Some da fila a etapa já enviada, por aqui ou pela API.
export async function reminderQueue(db: DB, org: Org, today: string, origin: string): Promise<QueueItem[]> {
  const candidates = await candidatesOf(db, org, today);
  if (candidates.length === 0) return [];
  const logged = await db
    .select()
    .from(reminderLog)
    .where(and(eq(reminderLog.organizationId, org.id), inArray(reminderLog.chargeId, candidates.map((candidate) => candidate.charge.id))));
  const items: QueueItem[] = [];
  for (const candidate of candidates) {
    const stage = currentStage(candidate.charge.dueOn, today);
    if (!stage) continue;
    const done = logged.some((row) => row.chargeId === candidate.charge.id && DELIVERED.has(row.status) && STAGE_RANK[row.stage] >= STAGE_RANK[stage]);
    if (done) continue;
    items.push({
      chargeId: candidate.charge.id,
      clientId: candidate.client.id,
      clientName: candidate.client.name,
      whatsapp: candidate.client.whatsapp,
      stage,
      label: STAGES[STAGE_RANK[stage]].label,
      dueOn: candidate.charge.dueOn,
      message: bodyOf(org, candidate, today, origin, stage),
    });
  }
  return items.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.clientName.localeCompare(b.clientName));
}

// Idempotente: marcar duas vezes, ou marcar uma etapa que a API já enviou, deixa o mesmo registro "enviado".
export async function markReminderSent(db: DB, organizationId: string, chargeId: string, stage: ReminderStage, now: Date): Promise<void> {
  const [charge] = await db.select({ id: charges.id }).from(charges).where(and(eq(charges.id, chargeId), eq(charges.organizationId, organizationId)));
  if (!charge) return;
  const at = now.toISOString();
  await db
    .insert(reminderLog)
    .values({ id: randomUUID(), organizationId, chargeId, stage, status: "enviado", createdAt: at, updatedAt: at })
    .onConflictDoUpdate({ target: [reminderLog.chargeId, reminderLog.stage], set: { status: "enviado", error: "", updatedAt: at }, setWhere: notInArray(reminderLog.status, [...DELIVERED]) });
}

// Desfaz só a marcação manual da fila (sem messageId). Um envio que saiu pela API fica registrado.
export async function unmarkReminderSent(db: DB, organizationId: string, chargeId: string, stage: ReminderStage): Promise<void> {
  await db
    .delete(reminderLog)
    .where(and(eq(reminderLog.organizationId, organizationId), eq(reminderLog.chargeId, chargeId), eq(reminderLog.stage, stage), eq(reminderLog.status, "enviado"), isNull(reminderLog.messageId)));
}
