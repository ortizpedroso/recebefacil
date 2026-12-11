import assert from "node:assert/strict";
import test from "node:test";
import { quoteOutcomes } from "./quote-report";
import type { DeclineReason, QuoteStatus } from "./quote";
import { quoteFollowups, quotes } from "./schema";
import { addOrganization, testDatabase } from "./test-support";

type Db = Awaited<ReturnType<typeof testDatabase>>;
let seq = 0;

async function quote(db: Db, org: string, status: QuoteStatus, extra: { sentAt?: string | null; decidedAt?: string | null; reason?: DeclineReason } = {}) {
  const id = `q${++seq}`;
  await db.insert(quotes).values({
    id, organizationId: org, code: `ORC-${seq}`, status, quotedOn: "2026-11-01", validUntil: "2026-12-30", paymentKind: "entrega", totalCents: 10_000,
    sentAt: extra.sentAt === undefined ? "2026-11-02T12:00:00.000Z" : extra.sentAt, decidedAt: extra.decidedAt ?? null, declineReason: extra.reason ?? "", createdAt: "2026-11-01T12:00:00.000Z", updatedAt: "2026-11-01T12:00:00.000Z",
  });
  return id;
}
const touch = (db: Db, org: string, quoteId: string, sentAt: string, stage: "lembrete" | "duvida" | "ultimo" = "lembrete") =>
  db.insert(quoteFollowups).values({ id: `f${++seq}`, organizationId: org, quoteId, revision: 1, stage, channel: "whatsapp", sentAt });

test("conta enviados, aprovados e recusados, com motivo vazio como Não informado", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-a");
  await quote(db, org, "enviado");
  await quote(db, org, "rascunho", { sentAt: null });
  await quote(db, org, "aprovado", { decidedAt: "2026-12-01T15:00:00.000Z" });
  await quote(db, org, "recusado", { decidedAt: "2026-12-01T15:00:00.000Z", reason: "preco" });
  await quote(db, org, "recusado", { decidedAt: "2026-12-02T15:00:00.000Z", reason: "preco" });
  await quote(db, org, "recusado", { decidedAt: "2026-12-02T15:00:00.000Z", reason: "" });
  await quote(db, org, "cancelado", { decidedAt: "2026-12-02T15:00:00.000Z" });
  const out = await quoteOutcomes(db, org, {});
  assert.equal(out.sent, 6);
  assert.equal(out.approved, 1);
  assert.equal(out.declined, 3);
  assert.deepEqual(out.byReason, [
    { reason: "preco", label: "Achei caro", count: 2 },
    { reason: "", label: "Não informado", count: 1 },
  ]);
  assert.equal(out.recoveredAfterFollowup, 0);
});

test("o período filtra pela data da decisão, inclusivo, no fuso da empresa", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-p");
  await quote(db, org, "recusado", { decidedAt: "2026-12-01T15:00:00.000Z", reason: "prazo" });
  await quote(db, org, "recusado", { decidedAt: "2026-12-10T15:00:00.000Z", reason: "outro" });
  // 02:00 UTC de 11/12 ainda é 10/12 em São Paulo
  await quote(db, org, "aprovado", { decidedAt: "2026-12-11T02:00:00.000Z" });
  const out = await quoteOutcomes(db, org, { from: "2026-12-05", to: "2026-12-10" });
  assert.equal(out.declined, 1);
  assert.equal(out.approved, 1);
  assert.deepEqual(out.byReason.map((r) => r.reason), ["outro"]);
  const onlyFrom = await quoteOutcomes(db, org, { from: "2026-12-10" });
  assert.equal(onlyFrom.declined + onlyFrom.approved, 2);
  const onlyTo = await quoteOutcomes(db, org, { to: "2026-12-01" });
  assert.equal(onlyTo.declined, 1);
});

test("isola por organização", async () => {
  const db = await testDatabase();
  const a = await addOrganization(db, "org-1");
  const b = await addOrganization(db, "org-2");
  await quote(db, a, "recusado", { decidedAt: "2026-12-01T15:00:00.000Z", reason: "preco" });
  const qb = await quote(db, b, "aprovado", { decidedAt: "2026-12-03T15:00:00.000Z" });
  await touch(db, b, qb, "2026-12-02T12:00:00.000Z");
  const out = await quoteOutcomes(db, a, {});
  assert.deepEqual({ sent: out.sent, approved: out.approved, declined: out.declined, recovered: out.recoveredAfterFollowup }, { sent: 1, approved: 0, declined: 1, recovered: 0 });
  assert.equal((await quoteOutcomes(db, b, {})).recoveredAfterFollowup, 1);
});

test("aprovado depois de uma retomada só conta com toque anterior à aprovação, uma vez por orçamento", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-r");
  const after = await quote(db, org, "aprovado", { decidedAt: "2026-12-05T12:00:00.000Z" });
  await touch(db, org, after, "2026-12-03T12:00:00.000Z", "lembrete");
  await touch(db, org, after, "2026-12-04T12:00:00.000Z", "duvida");
  const touchedLater = await quote(db, org, "aprovado", { decidedAt: "2026-12-05T12:00:00.000Z" });
  await touch(db, org, touchedLater, "2026-12-06T12:00:00.000Z");
  await quote(db, org, "aprovado", { decidedAt: "2026-12-05T12:00:00.000Z" });
  const declinedTouched = await quote(db, org, "recusado", { decidedAt: "2026-12-05T12:00:00.000Z", reason: "preco" });
  await touch(db, org, declinedTouched, "2026-12-03T12:00:00.000Z");
  const out = await quoteOutcomes(db, org, {});
  assert.equal(out.approved, 3);
  assert.equal(out.recoveredAfterFollowup, 1);
  assert.equal((await quoteOutcomes(db, org, { from: "2026-12-06" })).recoveredAfterFollowup, 0);
});
