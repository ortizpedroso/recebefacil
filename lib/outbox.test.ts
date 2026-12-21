import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { createCharge, registerPayment } from "./ledger";
import { cents } from "./money";
import { countPendingOutbox, enqueueOutbox, listDeadOutbox, outboxBackoffMs, processOutbox } from "./outbox";
import { outboxEvents } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";

// Fundação de confiança (spec v2): o evento nasce com o fato, processa com retry
// e, se esgotar as tentativas, fica visível na fila de mortos com o motivo.
test("recebimento enfileira pagamento.recebido uma vez só, mesmo com replay", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-outbox-pagamento");
  const client = await addClient(db, org, "Maria Souza");
  const chargeId = await createCharge(db, org, { clientId: client, amountCents: cents(10_000), dueOn: "2026-12-10", method: "Pix" });
  const input = { chargeId, amountCents: cents(10_000), paidOn: "2026-12-10", method: "Pix", note: "", idempotencyKey: "asaas:pay-1" };
  const paymentId = await registerPayment(db, org, input);
  const replay = await registerPayment(db, org, input);
  assert.equal(replay, paymentId);

  const rows = await db.select().from(outboxEvents).where(eq(outboxEvents.organizationId, org));
  assert.equal(rows.length, 1, "replay não duplica o evento");
  assert.equal(rows[0].topic, "pagamento.recebido");
  assert.equal(rows[0].status, "pendente");
  assert.deepEqual(JSON.parse(rows[0].payload), {
    chargeId,
    paymentId,
    amountCents: 10_000,
    feeCents: 0,
    method: "Pix",
    paidOn: "2026-12-10",
  });
});

test("enqueue com a mesma chave devolve null e não duplica", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-outbox-dedupe");
  const input = { organizationId: org, topic: "teste.evento", dedupeKey: "k1", payload: { a: 1 } };
  assert.ok(await enqueueOutbox(db, input));
  assert.equal(await enqueueOutbox(db, input), null);
  assert.equal((await db.select().from(outboxEvents)).length, 1);
});

test("processa, conclui e não reprocessa; evento futuro espera a hora", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-outbox-processa");
  const now = new Date("2026-12-21T12:00:00Z");
  await enqueueOutbox(db, { organizationId: org, topic: "teste.ok", dedupeKey: "agora", payload: {}, now });
  await enqueueOutbox(db, {
    organizationId: org,
    topic: "teste.ok",
    dedupeKey: "depois",
    payload: {},
    now,
    availableAt: new Date("2026-12-21T13:00:00Z"),
  });

  const seen: string[] = [];
  const handlers = { "teste.ok": async (event: { dedupeKey: string }) => void seen.push(event.dedupeKey) };
  assert.deepEqual(await processOutbox(db, handlers, { now }), { claimed: 1, done: 1, retried: 0, dead: 0 });
  assert.deepEqual(seen, ["agora"]);
  assert.deepEqual(await processOutbox(db, handlers, { now }), { claimed: 0, done: 0, retried: 0, dead: 0 });
  assert.equal(await countPendingOutbox(db, now), 0, "o futuro ainda não venceu");
  assert.equal(await countPendingOutbox(db, new Date("2026-12-21T13:00:00Z")), 1);
});

test("falha volta para a fila com espera crescente e morre visível no limite", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-outbox-morto");
  let now = new Date("2026-12-21T12:00:00Z");
  await enqueueOutbox(db, { organizationId: org, topic: "teste.falha", dedupeKey: "k", payload: {}, now });
  const handlers = {
    "teste.falha": async () => {
      throw new Error("SMTP fora do ar");
    },
  };

  assert.equal(outboxBackoffMs(1), 60_000);
  assert.ok(outboxBackoffMs(3) > outboxBackoffMs(2));

  const first = await processOutbox(db, handlers, { now, maxAttempts: 2 });
  assert.deepEqual(first, { claimed: 1, done: 0, retried: 1, dead: 0 });
  const [waiting] = await db.select().from(outboxEvents);
  assert.equal(waiting.status, "pendente");
  assert.equal(waiting.attempts, 1);
  assert.equal(waiting.lastError, "SMTP fora do ar");
  assert.equal(waiting.availableAt, "2026-12-21T12:01:00.000Z", "espera de 1 minuto após a 1ª falha");

  now = new Date("2026-12-21T12:01:00Z");
  const second = await processOutbox(db, handlers, { now, maxAttempts: 2 });
  assert.deepEqual(second, { claimed: 1, done: 0, retried: 0, dead: 1 });
  const dead = await listDeadOutbox(db, org);
  assert.equal(dead.length, 1);
  assert.equal(dead[0].status, "morto");
  assert.equal(dead[0].lastError, "SMTP fora do ar");
});

test("tópico sem consumidor não some em silêncio: falha com motivo registrado", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-outbox-sem-handler");
  const now = new Date("2026-12-21T12:00:00Z");
  await enqueueOutbox(db, { organizationId: org, topic: "pagamento.recebido", dedupeKey: "k", payload: {}, now });
  const report = await processOutbox(db, {}, { now, maxAttempts: 1 });
  assert.deepEqual(report, { claimed: 1, done: 0, retried: 0, dead: 1 });
  const [dead] = await listDeadOutbox(db, org);
  assert.match(dead.lastError, /Sem consumidor/);
});
