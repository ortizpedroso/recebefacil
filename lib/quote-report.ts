import { eq } from "drizzle-orm";
import { todayIn } from "./dates";
import type { DB } from "./db";
import { DECLINE_LABEL, type DeclineReason } from "./quote";
import { organizations, quoteFollowups, quotes } from "./schema";

export const NO_REASON_LABEL = "Não informado";

export type QuoteOutcomes = {
  sent: number;
  approved: number;
  declined: number;
  byReason: { reason: DeclineReason; label: string; count: number }[];
  recoveredAfterFollowup: number;
};

// from/to são datas YYYY-MM-DD (como "de/ate" dos relatórios), inclusivas, no fuso da empresa.
// A decisão (aprovado/recusado) entra pelo dia de decided_at; "enviados" entra pelo dia de sent_at.
export async function quoteOutcomes(db: DB, organizationId: string, range: { from?: string; to?: string } = {}): Promise<QuoteOutcomes> {
  const [org] = await db.select({ timezone: organizations.timezone }).from(organizations).where(eq(organizations.id, organizationId));
  const timeZone = org?.timezone || "America/Sao_Paulo";
  const dayOf = (iso: string) => todayIn(timeZone, new Date(iso));
  const inRange = (iso: string | null) => {
    if (!iso) return false;
    if (!range.from && !range.to) return true;
    const day = dayOf(iso);
    return (!range.from || day >= range.from) && (!range.to || day <= range.to);
  };

  const rows = await db.select().from(quotes).where(eq(quotes.organizationId, organizationId));
  const followups = await db.select({ quoteId: quoteFollowups.quoteId, sentAt: quoteFollowups.sentAt }).from(quoteFollowups).where(eq(quoteFollowups.organizationId, organizationId));
  const firstTouch = new Map<string, string>();
  for (const touch of followups) {
    const earliest = firstTouch.get(touch.quoteId);
    if (!earliest || touch.sentAt < earliest) firstTouch.set(touch.quoteId, touch.sentAt);
  }

  const reasons = new Map<DeclineReason, number>();
  let sent = 0;
  let approved = 0;
  let declined = 0;
  let recovered = 0;
  for (const quote of rows) {
    if (inRange(quote.sentAt)) sent += 1;
    if (!inRange(quote.decidedAt)) continue;
    if (quote.status === "recusado") {
      declined += 1;
      reasons.set(quote.declineReason, (reasons.get(quote.declineReason) ?? 0) + 1);
    } else if (quote.status === "aprovado") {
      approved += 1;
      const touched = firstTouch.get(quote.id);
      if (touched && quote.decidedAt && touched < quote.decidedAt) recovered += 1;
    }
  }

  const byReason = [...reasons.entries()]
    .map(([reason, count]) => ({ reason, label: reason ? (DECLINE_LABEL[reason] ?? NO_REASON_LABEL) : NO_REASON_LABEL, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "pt-BR"));
  return { sent, approved, declined, byReason, recoveredAfterFollowup: recovered };
}
