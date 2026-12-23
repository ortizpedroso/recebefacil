import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, isNotNull, lt } from "drizzle-orm";
import { stageOf, type AsaasPayment } from "./asaas";
import { planPriceCents } from "./billing";
import { todayIn } from "./dates";
import type { DB } from "./db";
import { logWarning } from "./log";
import { loadPlatformSettings } from "./platform-settings";
import { charges, organizations, platformCharges, platformEntries, subscriptions, type PlatformEntryKind } from "./schema";
import { subscriptionReference } from "./subscription";

const PLATFORM_TIMEZONE = "America/Sao_Paulo";
const SUBSCRIPTION_PREFIX = subscriptionReference("");

export type EntryAmounts = { grossCents: number; asaasFeeCents: number; merchantCents: number; platformCents: number };

// Os valores vêm do Asaas: o líquido depois da taxa dele e o que o split mandou ao lojista. Dinheiro em espécie não passou pela conta.
export function amountsOf(remote: AsaasPayment, kind: PlatformEntryKind): EntryAmounts | null {
  if (remote.status === "RECEIVED_IN_CASH" || remote.netCents === null) return null;
  const merchantCents = kind === "margem" ? remote.splitCents ?? 0 : 0;
  return { grossCents: remote.valueCents, asaasFeeCents: remote.valueCents - remote.netCents, merchantCents, platformCents: remote.netCents - merchantCents };
}

async function sourceOf(db: DB, reference: string | null): Promise<{ kind: PlatformEntryKind; organizationId: string } | null> {
  if (!reference) return null;
  if (reference.startsWith(SUBSCRIPTION_PREFIX)) return { kind: "mensalidade", organizationId: reference.slice(SUBSCRIPTION_PREFIX.length) };
  if (reference.startsWith("plat:")) {
    const [charge] = await db.select().from(platformCharges).where(eq(platformCharges.id, reference.slice(5)));
    if (!charge) return null;
    return { kind: charge.kind === "minimo" ? "minimo" : "pacote", organizationId: charge.organizationId };
  }
  const [charge] = await db.select({ organizationId: charges.organizationId }).from(charges).where(eq(charges.id, reference));
  return charge ? { kind: "margem", organizationId: charge.organizationId } : null;
}

const negate = (amounts: EntryAmounts): EntryAmounts => ({
  grossCents: -amounts.grossCents,
  asaasFeeCents: -amounts.asaasFeeCents,
  merchantCents: -amounts.merchantCents,
  platformCents: -amounts.platformCents,
});

// Cada pagamento do Asaas vira no máximo uma entrada e um estorno: webhook repetido não duplica nada.
export async function recordPlatformEntry(db: DB, effect: "settle" | "undo", remote: AsaasPayment, now: Date): Promise<void> {
  const source = await sourceOf(db, remote.externalReference);
  if (!source) return;
  const today = todayIn(PLATFORM_TIMEZONE, now);
  const row = { asaasPaymentId: remote.id, kind: source.kind, organizationId: source.organizationId, createdAt: now.toISOString() };
  if (effect === "settle") {
    if (stageOf(remote.status) !== "paid") return;
    const amounts = amountsOf(remote, source.kind);
    if (!amounts) return;
    await db.insert(platformEntries).values({ id: randomUUID(), ...row, reversal: false, occurredOn: remote.paidOn ?? today, ...amounts }).onConflictDoNothing();
    return;
  }
  const [original] = await db
    .select()
    .from(platformEntries)
    .where(and(eq(platformEntries.asaasPaymentId, remote.id), eq(platformEntries.reversal, false)));
  if (!original) return;
  await db.insert(platformEntries).values({ id: randomUUID(), ...row, reversal: true, occurredOn: today, ...negate(original) }).onConflictDoNothing();
}

// O livro nunca segura um recebimento: se a anotação falhar, o pagamento segue confirmado e só a anotação se perde.
export async function notePlatformEntry(db: DB, effect: "settle" | "undo", remote: AsaasPayment, now: Date): Promise<void> {
  try {
    await db.transaction((savepoint) => recordPlatformEntry(savepoint as DB, effect, remote, now));
  } catch (error) {
    logWarning("plataforma.livro", error);
  }
}

export function shiftMonth(month: string, steps: number): string {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + steps, 1));
  return date.toISOString().slice(0, 7);
}

export function isMonth(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value));
}

export const currentMonth = (now: Date = new Date()) => todayIn(PLATFORM_TIMEZONE, now).slice(0, 7);

export type PlatformEntryRow = typeof platformEntries.$inferSelect & { company: string };

export async function platformEntriesOf(db: DB, month: string): Promise<PlatformEntryRow[]> {
  const rows = await db
    .select({ entry: platformEntries, company: organizations.tradeName })
    .from(platformEntries)
    .innerJoin(organizations, eq(organizations.id, platformEntries.organizationId))
    .where(and(gte(platformEntries.occurredOn, `${month}-01`), lt(platformEntries.occurredOn, `${shiftMonth(month, 1)}-01`)))
    .orderBy(desc(platformEntries.occurredOn), desc(platformEntries.createdAt));
  return rows.map((row) => ({ ...row.entry, company: row.company }));
}

export type RevenueMonth = { month: string; mensalidades: number; margem: number };

export type PlatformReport = {
  month: string;
  entries: PlatformEntryRow[];
  totals: { mensalidades: number; margem: number; total: number };
  series: RevenueMonth[];
  recurringCents: number;
  activeSubscriptions: number;
};

const sumOf = (rows: { kind: PlatformEntryKind; platformCents: number }[], kind: PlatformEntryKind) =>
  rows.filter((row) => row.kind === kind).reduce((sum, row) => sum + row.platformCents, 0);
// Pacote/créditos e mínimo são receita direta do lojista, como a mensalidade:
// entram no mesmo balde do relatório; a linha individual guarda o tipo exato.
const directOf = (rows: { kind: PlatformEntryKind; platformCents: number }[]) =>
  rows.filter((row) => row.kind !== "margem").reduce((sum, row) => sum + row.platformCents, 0);

export async function platformReport(db: DB, month: string): Promise<PlatformReport> {
  const first = shiftMonth(month, -11);
  const [entries, window, active, settings] = await Promise.all([
    platformEntriesOf(db, month),
    db
      .select({ kind: platformEntries.kind, platformCents: platformEntries.platformCents, occurredOn: platformEntries.occurredOn })
      .from(platformEntries)
      .where(and(gte(platformEntries.occurredOn, `${first}-01`), lt(platformEntries.occurredOn, `${shiftMonth(month, 1)}-01`)))
      .orderBy(asc(platformEntries.occurredOn)),
    db
      .select({ planCode: subscriptions.planCode })
      .from(subscriptions)
      .where(and(eq(subscriptions.status, "ativa"), isNotNull(subscriptions.asaasSubscriptionId))),
    loadPlatformSettings(db),
  ]);
  const series = Array.from({ length: 12 }, (_, index) => {
    const key = shiftMonth(first, index);
    const rows = window.filter((row) => row.occurredOn.startsWith(key));
    return { month: key, mensalidades: directOf(rows), margem: sumOf(rows, "margem") };
  });
  const mensalidades = directOf(entries);
  const margem = sumOf(entries, "margem");
  return {
    month,
    entries,
    totals: { mensalidades, margem, total: mensalidades + margem },
    series,
    recurringCents: active.reduce((sum, row) => sum + planPriceCents(settings, row.planCode), 0),
    activeSubscriptions: active.length,
  };
}

export const ENTRY_LABEL: Record<PlatformEntryKind, string> = { mensalidade: "Mensalidade", margem: "Margem", pacote: "Pacote/créditos", minimo: "Mínimo mensal" };

export const entryLabel = (entry: Pick<PlatformEntryRow, "kind" | "reversal">) => (entry.reversal ? `Estorno de ${ENTRY_LABEL[entry.kind].toLowerCase()}` : ENTRY_LABEL[entry.kind]);
