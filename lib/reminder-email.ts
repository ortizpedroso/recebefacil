import { daysLate, formatDateBR } from "./dates";
import type { ReminderStage } from "./schema";

export type ReminderEmailInput = { company: string; companyEmail: string; stage: ReminderStage; dueOn: string; today: string; title: string; body: string };

function subjectOf({ company, stage, dueOn, today, title }: ReminderEmailInput): string {
  if (stage === "antes") {
    const ahead = -daysLate(dueOn, today);
    return `${company}: ${title} vence ${ahead === 1 ? "amanhã" : `em ${ahead} dias`} (${formatDateBR(dueOn)})`;
  }
  if (stage === "no_dia") return `${company}: ${title} vence hoje`;
  return `${company}: pagamento em aberto de ${title}`;
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Puro. O corpo é o mesmo texto do WhatsApp, com o link de pagamento. A resposta vai para o e-mail da empresa, não para a plataforma.
export function reminderEmail(input: ReminderEmailInput): { subject: string; text: string; replyTo?: string } {
  const replyTo = EMAIL_PATTERN.test(input.companyEmail.trim()) ? input.companyEmail.trim() : undefined;
  const footer = `Mensagem automática enviada pelo RecebeFácil em nome de ${input.company}.${replyTo ? " Para falar com a empresa ou deixar de receber estes lembretes, responda este e-mail." : ""}`;
  return { subject: subjectOf(input), text: `${input.body}\n\n--\n${footer}`, ...(replyTo ? { replyTo } : {}) };
}
