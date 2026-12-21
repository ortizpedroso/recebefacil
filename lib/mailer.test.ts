import assert from "node:assert/strict";
import test from "node:test";
import { createPasswordReset, createSession, createUser, resetEmailText, resetPassword, userFromToken, authenticate } from "./auth";
import { decryptSecret } from "./crypto";
import { emailView, EMAIL_ENV_INCOMPLETE, EMAIL_NOT_CONFIGURED, saveEmailForm, sendEmail, type MailTransport } from "./mailer";
import { loadPlatformSettings } from "./platform-settings";
import { testDatabase } from "./test-support";

const hostinger = { host: "smtp.hostinger.com", port: "465", user: "Nao-Responda@Loja.com.br", password: "senha-da-caixa", fromName: "RecebeFácil" };

function capture() {
  const sent: { from: string; to: string; subject: string; text: string }[] = [];
  const seen: { host: string; port: number; password: string }[] = [];
  return {
    sent,
    seen,
    transport: (config: { host: string; port: number }, password: string): MailTransport => {
      seen.push({ host: config.host, port: config.port, password });
      return { sendMail: async (message) => void sent.push(message) };
    },
  };
}

test("sem configuração, o envio recusa com a mensagem que aponta a tela", async () => {
  const db = await testDatabase();
  await assert.rejects(sendEmail(db, { to: "a@b.com", subject: "x", text: "y" }), new RegExp(EMAIL_NOT_CONFIGURED.slice(0, 30)));
});

test("os dados da Hostinger são salvos com a senha cifrada, e a senha em branco mantém a salva", async () => {
  const db = await testDatabase();
  await saveEmailForm(db, hostinger, "dono");
  let row = await loadPlatformSettings(db);
  assert.equal(decryptSecret(row.smtpPasswordEnc), "senha-da-caixa");
  assert.notEqual(row.smtpPasswordEnc, "senha-da-caixa");
  assert.deepEqual(emailView(row), { configured: true, host: "smtp.hostinger.com", port: 465, user: "nao-responda@loja.com.br", fromName: "RecebeFácil", password: true });
  await saveEmailForm(db, { ...hostinger, port: "587", password: "" }, "dono");
  row = await loadPlatformSettings(db);
  assert.equal(row.smtpPort, 587);
  assert.equal(decryptSecret(row.smtpPasswordEnc), "senha-da-caixa");
});

test("porta, servidor e usuário inválidos são recusados antes de salvar", async () => {
  const db = await testDatabase();
  await assert.rejects(saveEmailForm(db, { ...hostinger, port: "25" }, "dono"), /465 \(SSL\) ou 587/);
  await assert.rejects(saveEmailForm(db, { ...hostinger, host: "smtp.hostinger.com\r\nRCPT" }, "dono"), /só letras, números/);
  await assert.rejects(saveEmailForm(db, { ...hostinger, user: "sem-arroba" }, "dono"), /endereço de e-mail completo/);
  await assert.rejects(saveEmailForm(db, { ...hostinger, password: "" }, "dono"), /Informe a senha/);
});

test("o e-mail sai pelo servidor salvo, com a senha decifrada e o nome de quem envia", async () => {
  const db = await testDatabase();
  await saveEmailForm(db, hostinger, "dono");
  const mail = capture();
  await sendEmail(db, { to: "cliente@x.com", subject: "Oi", text: "Corpo" }, { transport: mail.transport });
  assert.deepEqual(mail.seen, [{ host: "smtp.hostinger.com", port: 465, password: "senha-da-caixa" }]);
  assert.deepEqual(mail.sent, [{ from: '"RecebeFácil" <nao-responda@loja.com.br>', to: "cliente@x.com", subject: "Oi", text: "Corpo" }]);
});

test("recuperar a senha: link de uso único, que troca a senha e derruba as sessões abertas", async () => {
  const db = await testDatabase();
  const user = await createUser(db, { name: "Ana Souza", email: "ana@loja.com", password: "senha-antiga-1" });
  const { token: oldSession } = await createSession(db, user.id);
  assert.equal(await createPasswordReset(db, "ninguem@loja.com", "https://app.test"), null);
  const reset = await createPasswordReset(db, "ANA@loja.com", "https://app.test/");
  assert.ok(reset);
  assert.match(reset.link, /^https:\/\/app\.test\/redefinir-senha\?token=[\w-]{40,}$/);
  assert.match(resetEmailText(reset.user.name, reset.link), /^Olá, Ana!/);
  const token = new URL(reset.link).searchParams.get("token") ?? "";
  await assert.rejects(resetPassword(db, token, "curta"), /pelo menos 8/);
  await resetPassword(db, token, "senha-nova-123");
  assert.ok(await authenticate(db, "ana@loja.com", "senha-nova-123"));
  assert.equal(await authenticate(db, "ana@loja.com", "senha-antiga-1"), null);
  assert.equal(await userFromToken(db, oldSession), null, "a sessão antiga caiu");
  await assert.rejects(resetPassword(db, token, "outra-senha-123"), /expirou ou já foi usado/);
});

test("link de recuperação vence em uma hora e só o último pedido vale", async () => {
  const db = await testDatabase();
  await createUser(db, { name: "Ana", email: "ana@loja.com", password: "senha-antiga-1" });
  const now = new Date("2026-12-03T12:00:00Z");
  const first = await createPasswordReset(db, "ana@loja.com", "https://app.test", now);
  const second = await createPasswordReset(db, "ana@loja.com", "https://app.test", now);
  const tokenOf = (link: string) => new URL(link).searchParams.get("token") ?? "";
  await assert.rejects(resetPassword(db, tokenOf(first!.link), "senha-nova-123", now), /expirou/);
  await assert.rejects(resetPassword(db, tokenOf(second!.link), "senha-nova-123", new Date("2026-12-03T13:01:00Z")), /expirou/);
  await resetPassword(db, tokenOf(second!.link), "senha-nova-123", new Date("2026-12-03T12:59:00Z"));
});

test("SMTP do ambiente tem precedência e não precisa de credencial no banco", async () => {
  const db = await testDatabase();
  const mail = capture();
  await sendEmail(
    db,
    { to: "cliente@x.com", subject: "Oi", text: "Corpo" },
    {
      transport: mail.transport,
      env: {
        SMTP_HOST: "smtp.hostinger.com",
        SMTP_PORT: "587",
        SMTP_USER: "Nao-Responda@RecebeFacil.com.br",
        SMTP_PASSWORD: "segredo-do-ambiente",
        SMTP_FROM_NAME: "RecebeFácil",
      },
    },
  );
  assert.deepEqual(mail.seen, [{ host: "smtp.hostinger.com", port: 587, password: "segredo-do-ambiente" }]);
  assert.equal(mail.sent[0].from, '"RecebeFácil" <nao-responda@recebefacil.com.br>');
});

test("ambiente SMTP parcial falha com motivo claro, sem cair para outra caixa", async () => {
  const db = await testDatabase();
  await saveEmailForm(db, hostinger, "dono");
  await assert.rejects(
    sendEmail(db, { to: "cliente@x.com", subject: "Oi", text: "Corpo" }, { env: { SMTP_HOST: "smtp.hostinger.com" } }),
    new RegExp(EMAIL_ENV_INCOMPLETE.slice(0, 35)),
  );
});
