process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { decryptSecret } from "./crypto";
import { DomainError } from "./errors";
import { loadPlatformSettings, platformSettingsView, saveWhatsAppForm } from "./platform-settings";
import { platformSettings } from "./schema";
import { testDatabase } from "./test-support";

let shared: ReturnType<typeof testDatabase> | undefined;
async function freshDb() {
  shared ??= testDatabase();
  const db = await shared;
  await db.delete(platformSettings);
  return db;
}

test("sem credenciais o WhatsApp aparece como não configurado", async () => {
  const db = await freshDb();
  const view = platformSettingsView(await loadPlatformSettings(db));
  assert.deepEqual(view.whatsapp, { configured: false, phoneNumberId: "", accessToken: false, appSecret: false, verifyToken: false });
});

test("salvar cifra os segredos, marca como configurado e a tela não recebe o texto", async () => {
  const db = await freshDb();
  await saveWhatsAppForm(db, { accessToken: "EAAG-token-secreto", phoneNumberId: "123456789", appSecret: "app-secreto", verifyToken: "verifica-123" }, "dono");
  const row = await loadPlatformSettings(db);
  assert.match(row.whatsappAccessTokenEnc, /^v1:/);
  assert.equal(decryptSecret(row.whatsappAccessTokenEnc), "EAAG-token-secreto");
  const view = platformSettingsView(row);
  assert.equal(view.whatsapp.configured, true);
  assert.equal(view.whatsapp.phoneNumberId, "123456789");
  const shown = JSON.stringify(view);
  for (const forbidden of ["EAAG-token-secreto", "app-secreto", "verifica-123", row.whatsappAccessTokenEnc, row.whatsappAppSecretEnc, row.whatsappVerifyTokenEnc]) {
    assert.ok(!shown.includes(forbidden), "a tela não pode receber segredo nem texto cifrado");
  }
});

test("segredos em branco mantêm o salvo, inclusive o token de acesso", async () => {
  const db = await freshDb();
  await saveWhatsAppForm(db, { accessToken: "EAAG-token-secreto", phoneNumberId: "123456789", appSecret: "app-secreto", verifyToken: "verifica-123" }, "dono");
  await saveWhatsAppForm(db, { accessToken: "", phoneNumberId: "987654321", appSecret: "", verifyToken: "" }, "dono");
  const row = await loadPlatformSettings(db);
  assert.equal(row.whatsappPhoneNumberId, "987654321");
  assert.equal(decryptSecret(row.whatsappAccessTokenEnc), "EAAG-token-secreto");
  assert.equal(decryptSecret(row.whatsappAppSecretEnc), "app-secreto");
  assert.equal(decryptSecret(row.whatsappVerifyTokenEnc), "verifica-123");
});

test("sem token salvo, token em branco é recusado", async () => {
  const db = await freshDb();
  await assert.rejects(saveWhatsAppForm(db, { accessToken: "", phoneNumberId: "123456789" }, "dono"), (error) => error instanceof DomainError);
  assert.equal(platformSettingsView(await loadPlatformSettings(db)).whatsapp.configured, false);
});
