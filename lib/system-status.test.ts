import assert from "node:assert/strict";
import test from "node:test";
import { buildSystemStatus } from "./system-status";
import type { PlatformSettingsRow } from "./platform-settings";

const settings = {
  asaasEnvironment: "sandbox", asaasApiKeyEnc: "x", asaasWalletId: "w", asaasWebhookTokenEnc: "t",
  asaasAccountName: "Teste", smtpHost: "", smtpPort: 587, smtpUser: "", smtpPasswordEnc: "", smtpFromName: "",
  whatsappAccessTokenEnc: "", whatsappPhoneNumberId: "", whatsappAppSecretEnc: "", whatsappVerifyTokenEnc: "",
  metaAppId: "", metaConfigId: "",
} as unknown as PlatformSettingsRow;
const health = { at: "", ok: true, outbox: { pendente: 0, processando: 0, concluido: 3, morto: 0, oldestPendingMinutes: null }, dead: [], errorsLast24h: { total: 0, byScope: [] }, alerts: [] };
const goodEnv = {
  DATABASE_URL: "postgres://x", RECEBEFACIL_SECRET: "s".repeat(40), APP_ORIGIN: "https://app.exemplo.com.br",
  PLATFORM_OWNER_EMAILS: "dono@exemplo.com.br", PLATFORM_OWNER_CODE: "codigo-longo-123",
};

test("status: banco/fila ok, sandbox e externos pendentes, sem segredo", () => {
  const report = buildSystemStatus({ env: { ...goodEnv, SMTP_PASSWORD: "segredo-smtp" }, settings, dbOk: true, dbMs: 4, health });
  const byId = Object.fromEntries(report.items.map((i) => [i.id, i.status]));
  assert.equal(byId.banco, "ok");
  assert.equal(byId.fila, "ok");
  assert.equal(byId.asaas, "pendente");
  assert.equal(byId["meta-whatsapp"], "pendente");
  assert.equal(byId.smtp, "erro"); // parcial no ambiente
  assert.doesNotMatch(JSON.stringify(report), /segredo-smtp/);
  assert.equal(report.summary.ok + report.summary.pendente + report.summary.erro, report.items.length);
});

test("status: banco fora e fila morta viram erro com ação", () => {
  const report = buildSystemStatus({
    env: goodEnv, settings, dbOk: false,
    health: { ...health, ok: false, outbox: { ...health.outbox, morto: 2 }, alerts: [{ level: "critico", code: "outbox.morto", message: "2 mortos" }] },
  });
  const byId = Object.fromEntries(report.items.map((i) => [i.id, i]));
  assert.equal(byId.banco.status, "erro");
  assert.equal(byId.fila.status, "erro");
  assert.match(byId.fila.action, /mortos/);
});
