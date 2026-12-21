import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { redactSecrets } from "./log";
import { healthReport, sendHealthAlerts } from "./observability";
import { enqueueOutbox, processOutbox } from "./outbox";
import { errorEvents } from "./schema";
import { addOrganization, testDatabase } from "./test-support";

// Observabilidade (spec v2): erro de dinheiro/fila alerta humano com motivo,
// e segredo nunca aparece em log nem em alerta.

test("saúde limpa não gera alerta", async () => {
  const db = await testDatabase();
  const report = await healthReport(db, new Date());
  assert.equal(report.ok, true);
  assert.deepEqual(report.alerts, []);
  assert.equal(report.outbox.morto, 0);
});

test("fila de mortos e pendente parado viram alerta com motivo", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-obs-fila");
  const now = new Date();
  // Evento que esgota as tentativas.
  await enqueueOutbox(db, { organizationId: org, topic: "teste.falha", dedupeKey: "morto", payload: {}, now });
  await processOutbox(db, { "teste.falha": async () => { throw new Error("SMTP fora token=abc123"); } }, { now, maxAttempts: 1 });
  // Evento pendente vencido há 2 horas (cron parado).
  await enqueueOutbox(db, {
    organizationId: org,
    topic: "teste.ok",
    dedupeKey: "parado",
    payload: {},
    now: new Date(now.getTime() - 2 * 60 * 60_000),
    availableAt: new Date(now.getTime() - 2 * 60 * 60_000),
  });

  const report = await healthReport(db, now);
  assert.equal(report.ok, false);
  assert.equal(report.outbox.morto, 1);
  assert.ok(report.alerts.some((a) => a.code === "outbox.morto" && a.level === "critico"));
  assert.ok(report.alerts.some((a) => a.code === "outbox.parado"));
  // O motivo do morto aparece, mas sem o segredo que veio na mensagem.
  assert.equal(report.dead.length, 1);
  assert.ok(!report.dead[0].lastError.includes("abc123"));
});

test("erro repetido no mesmo escopo em 24h alerta; erro velho não conta", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-obs-erros");
  const now = new Date();
  for (let i = 0; i < 10; i++) {
    await db.insert(errorEvents).values({
      id: randomUUID(), organizationId: org, scope: "webhook.asaas", message: "falha",
      createdAt: new Date(now.getTime() - 60_000).toISOString(),
    });
  }
  await db.insert(errorEvents).values({
    id: randomUUID(), organizationId: org, scope: "tela", message: "antigo",
    createdAt: new Date(now.getTime() - 48 * 60 * 60_000).toISOString(),
  });
  const report = await healthReport(db, now);
  assert.equal(report.errorsLast24h.total, 10);
  assert.ok(report.alerts.some((a) => a.code === "erros.repetidos"));
});

test("alerta vai ao webhook configurado e falha de entrega não derruba", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-obs-webhook");
  const now = new Date();
  await enqueueOutbox(db, { organizationId: org, topic: "teste.falha", dedupeKey: "morto", payload: {}, now });
  await processOutbox(db, { "teste.falha": async () => { throw new Error("quebrou"); } }, { now, maxAttempts: 1 });
  const report = await healthReport(db, now);

  let received = "";
  const ok = await sendHealthAlerts(report, {
    url: "https://alertas.exemplo/hook",
    fetchImpl: async (_url, init) => { received = String(init?.body ?? ""); return new Response("ok"); },
  });
  assert.equal(ok.sent, true);
  assert.ok(received.includes("fila de mortos"));

  const semUrl = await sendHealthAlerts(report, { url: "" });
  assert.equal(semUrl.sent, false);

  const falhou = await sendHealthAlerts(report, {
    url: "https://alertas.exemplo/hook",
    fetchImpl: async () => { throw new Error("rede fora"); },
  });
  assert.equal(falhou.sent, false);
});

test("redactSecrets esconde chave, token e senha sem apagar o resto", () => {
  const text = redactSecrets("falha Bearer abc.def token=xyz senha: 1234 chave $aact_1234567890 fim");
  assert.ok(!text.includes("abc.def"));
  assert.ok(!text.includes("xyz"));
  assert.ok(!text.includes("1234"));
  assert.ok(!text.includes("$aact_"));
  assert.ok(text.includes("falha"));
  assert.ok(text.includes("fim"));
});
