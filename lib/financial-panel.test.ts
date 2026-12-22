import assert from "node:assert/strict";
import test from "node:test";
import { panelSummary, statementLines } from "./financial-panel";
import type { FinancialEntry } from "./financial-ledger";

const entry = (partial: Partial<FinancialEntry>): FinancialEntry => ({
  id: "e1", organizationId: "org", chargeId: "c1", paymentId: "p1", kind: "recebimento", method: "Pix",
  grossCents: 10_000, processorFeeCents: 199, platformFeeCents: 50, netCents: 9_751,
  occurredOn: "2026-12-20", availableOn: "2026-12-20", priceTableVersion: "2026-12-20",
  reason: "", rule: "", reversesEntryId: null, sourceKey: "k", createdAt: "2026-12-20T12:00:00Z",
  ...partial,
} as FinancialEntry);

test("três números e previsão 7/30/60/90 saem do registro, com estorno negativo", () => {
  const entries = [
    entry({ id: "a", netCents: 9_751, occurredOn: "2026-12-20", availableOn: "2026-12-20" }),
    entry({ id: "b", netCents: 28_416, occurredOn: "2026-12-20", availableOn: "2027-01-21", method: "Cartão" }),
    entry({ id: "c", netCents: 5_000, occurredOn: "2026-11-10", availableOn: "2026-12-25" }),
    entry({ id: "d", kind: "estorno", netCents: -1_000, occurredOn: "2026-12-21", availableOn: "2026-12-21" }),
  ];
  const summary = panelSummary(entries, "2026-12-21");
  assert.equal(summary.availableNowCents, 9_751 - 1_000);
  assert.equal(summary.futureCents, 28_416 + 5_000);
  assert.equal(summary.earnedThisMonthCents, 9_751 + 28_416 - 1_000);
  assert.deepEqual(summary.forecast.map((f) => f.days), [7, 30, 60, 90]);
  assert.equal(summary.forecast[0].incomingCents, 5_000);
  assert.equal(summary.forecast[1].incomingCents, 5_000);
  assert.equal(summary.forecast[2].incomingCents, 33_416);
  assert.equal(summary.forecast[3].cumulativeCents, summary.availableNowCents + summary.futureCents);
  assert.deepEqual(summary.byDate.map((row) => row.availableOn), ["2026-12-25", "2027-01-21"]);
});

test("extrato ordena do mais recente e marca liberado x a liberar com taxas somadas", () => {
  const lines = statementLines([
    entry({ id: "old", occurredOn: "2026-12-10", availableOn: "2026-12-10" }),
    entry({ id: "new", occurredOn: "2026-12-20", availableOn: "2027-01-21" }),
  ], "2026-12-21");
  assert.equal(lines[0].id, "new");
  assert.equal(lines[0].released, false);
  assert.equal(lines[1].released, true);
  assert.equal(lines[0].feesCents, 249);
});
