import { shiftDays } from "./dates";
import { MONTHLY_MINIMUM_CENTS, MONTHLY_MINIMUM_FREE_DAYS } from "./fees";
import type { FinancialEntry } from "./financial-ledger";

// Painel financeiro (spec v2, fase 3): os três números do modo Simples e a previsão saem só do
// registro financeiro append-only — mesma fonte do extrato, sem saldo de terceiro e sem número inventado.
// "Você tem" = líquido já liberado; "vai receber" = líquido com data futura; "ganhou este mês" =
// líquido dos lançamentos do mês (estorno entra negativo no mês em que aconteceu).

export type PanelSummary = {
  availableNowCents: number;
  futureCents: number;
  earnedThisMonthCents: number;
  forecast: { days: number; untilOn: string; cumulativeCents: number; incomingCents: number }[];
  byDate: { availableOn: string; netCents: number }[];
};

type EntryLike = Pick<FinancialEntry, "netCents" | "occurredOn" | "availableOn">;

export function panelSummary(entries: EntryLike[], today: string): PanelSummary {
  const month = today.slice(0, 7);
  const availableNowCents = entries.filter((e) => e.availableOn <= today).reduce((s, e) => s + e.netCents, 0);
  const future = entries.filter((e) => e.availableOn > today);
  const byDateMap = new Map<string, number>();
  for (const entry of future) byDateMap.set(entry.availableOn, (byDateMap.get(entry.availableOn) ?? 0) + entry.netCents);
  const byDate = [...byDateMap.entries()].map(([availableOn, netCents]) => ({ availableOn, netCents })).sort((a, b) => a.availableOn.localeCompare(b.availableOn));
  const forecast = [7, 30, 60, 90].map((days) => {
    const untilOn = shiftDays(today, days);
    const incomingCents = byDate.filter((row) => row.availableOn <= untilOn).reduce((s, row) => s + row.netCents, 0);
    return { days, untilOn, incomingCents, cumulativeCents: availableNowCents + incomingCents };
  });
  return {
    availableNowCents,
    futureCents: future.reduce((s, e) => s + e.netCents, 0),
    earnedThisMonthCents: entries.filter((e) => e.occurredOn.startsWith(month)).reduce((s, e) => s + e.netCents, 0),
    forecast,
    byDate,
  };
}

// Extrato linha a linha, do mais recente para o mais antigo, com saldo liberado acumulado até cada linha.
export function statementLines(entries: FinancialEntry[], today: string) {
  const sorted = [...entries].sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAt.localeCompare(a.createdAt));
  return sorted.map((entry) => ({
    ...entry,
    released: entry.availableOn <= today,
    feesCents: entry.processorFeeCents + entry.platformFeeCents,
  }));
}


// Mínimo mensal abatível (decisão de 22/12/2026): R$ 29,90 por lojista ativo, 100% abatido das
// taxas da plataforma do mês; primeiros 30 dias grátis. Aqui é cálculo e estado transparente —
// nenhuma cobrança é inventada nesta fatia.
export type MonthlyMinimumState = {
  minimumCents: number;
  platformFeesThisMonthCents: number;
  remainingCents: number;
  freeUntilOn: string;
  inFreePeriod: boolean;
};

export function monthlyMinimumState(entries: Pick<FinancialEntry, "platformFeeCents" | "occurredOn">[], orgCreatedAt: string, today: string): MonthlyMinimumState {
  const month = today.slice(0, 7);
  const platformFeesThisMonthCents = Math.max(0, entries.filter((e) => e.occurredOn.startsWith(month)).reduce((s, e) => s + e.platformFeeCents, 0));
  const freeUntilOn = shiftDays(orgCreatedAt.slice(0, 10), MONTHLY_MINIMUM_FREE_DAYS);
  const inFreePeriod = today < freeUntilOn;
  return {
    minimumCents: MONTHLY_MINIMUM_CENTS,
    platformFeesThisMonthCents,
    remainingCents: inFreePeriod ? 0 : Math.max(0, MONTHLY_MINIMUM_CENTS - platformFeesThisMonthCents),
    freeUntilOn,
    inFreePeriod,
  };
}
