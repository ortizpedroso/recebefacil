process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { createCharge } from "./ledger";
import { saveEmailForm } from "./mailer";
import { cents } from "./money";
import { saveWhatsAppSettings } from "./platform-settings";
import { listReminders, PLATFORM_MONTHLY_QUOTA, runReminders } from "./reminder";
import { charges, clients, members, organizations, reminderLog, subscriptions, whatsappAccounts } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";
import type { DB } from "./db";
import { welcomeEmail, sendWelcome } from "./welcome";
import { connectWhatsApp, saveSignupSettings, whatsAppAccountView } from "./whatsapp-connect";

const at = (day: string) => new Date(`${day}T15:00:00Z`);
type Sent = { to: string; subject: string; text: string; html?: string; replyTo?: string };

function mailbox(failing = false) {
  const sent: Sent[] = [];
  return { sent, mail: { transport: () => ({ sendMail: async (message: Sent) => (failing ? Promise.reject(new Error("smtp fora")) : sent.push(message)) }) } };
}

async function world(plan: "gestao" | "integrado", status: "ativa" | "teste" = "ativa") {
  const db = await testDatabase();
  await saveEmailForm(db, { host: "smtp.exemplo.com", port: "465", user: "contato@recebefacil.com", password: "senha", fromName: "RecebeFácil" }, "teste");
  const org = await addOrganization(db, `org-${plan}-${status}`);
  await db.update(organizations).set({ tradeName: "Doces da Ana", email: "ana@doces.com" }).where(eq(organizations.id, org));
  await db.insert(subscriptions).values({ id: `sub-${org}`, organizationId: org, planCode: plan, status, trialEndsOn: "2099-01-01", periodEndsOn: "2099-01-01" });
  const client = await addClient(db, org, "Carla Mendes");
  await db.update(clients).set({ email: "carla@cliente.com" }).where(eq(clients.id, client));
  const charge = await createCharge(db, org, { clientId: client, amountCents: cents(18_000), dueOn: "2026-12-10", method: "Pix" });
  return { db, org, client, charge };
}

const noFetch = (async () => {
  throw new Error("sem rede no teste");
}) as unknown as typeof fetch;

test("e-mail da régua: sai uma vez por etapa, com resposta para a empresa, e tenta de novo se o SMTP falhar", async () => {
  const { db } = await world("gestao");
  const down = mailbox(true);
  const first = await runReminders(db, { now: at("2026-12-07"), origin: "https://app.test", fetch: noFetch, mail: down.mail });
  assert.equal(first.emailed, 0, "SMTP fora: não conta como enviado");

  const box = mailbox();
  const retry = await runReminders(db, { now: at("2026-12-07"), origin: "https://app.test", fetch: noFetch, mail: box.mail });
  assert.equal(retry.emailed, 1, "a etapa liberada sai na rotina seguinte");
  assert.equal(box.sent[0].to, "carla@cliente.com");
  assert.equal(box.sent[0].replyTo, "ana@doces.com");
  assert.match(box.sent[0].subject, /Doces da Ana: .* vence em 3 dias \(10\/12\/2026\)/);
  assert.match(box.sent[0].text, /https:\/\/app\.test\/p\/[A-Za-z0-9_-]{31}/);

  await runReminders(db, { now: at("2026-12-07"), origin: "https://app.test", fetch: noFetch, mail: box.mail });
  assert.equal(box.sent.length, 1, "rodar de novo no mesmo dia não repete");
  await runReminders(db, { now: at("2026-12-10"), origin: "https://app.test", fetch: noFetch, mail: box.mail });
  assert.match(box.sent[1].subject, /vence hoje/);
});

test("e-mail da régua: cobrança com pagamento no Asaas fica de fora, porque o Asaas já manda o e-mail dele", async () => {
  const { db, charge } = await world("integrado");
  await db.update(charges).set({ asaasPaymentId: "pay_1" }).where(eq(charges.id, charge));
  const box = mailbox();
  await runReminders(db, { now: at("2026-12-07"), origin: "https://app.test", fetch: noFetch, mail: box.mail });
  assert.equal(box.sent.length, 0);
});

async function spendPlatformQuota(db: DB, org: string, used: number) {
  const iso = at("2026-12-02").toISOString();
  for (let index = 0; index < used; index += 1) {
    await db.insert(reminderLog).values({ id: `old-${index}`, organizationId: org, chargeId: `old-charge-${index}`, stage: "antes", status: "enviado", messageId: `wamid.old${index}`, via: "plataforma", createdAt: iso, updatedAt: iso });
  }
}

test("número da plataforma: vale para qualquer plano até a cota do mês; esgotada, o lembrete fica na fila de um toque", async () => {
  const { db, org } = await world("gestao");
  await saveWhatsAppSettings(db, { accessToken: "tok-plataforma", phoneNumberId: "11111111" }, "teste");
  await spendPlatformQuota(db, org, PLATFORM_MONTHLY_QUOTA);
  let calls = 0;
  const meta = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ messages: [{ id: "wamid.novo" }] }), { status: 200 });
  }) as typeof fetch;
  await runReminders(db, { now: at("2026-12-07"), origin: "https://app.test", fetch: meta, mail: mailbox().mail });
  assert.equal(calls, 0, "cota esgotada não chama a Meta");
  assert.deepEqual((await listReminders(db, org)).filter((row) => row.chargeId.startsWith("old") === false).map((row) => [row.status, row.attempts]), [["pendente", 0]]);

  await db.delete(reminderLog).where(eq(reminderLog.id, "old-0"));
  await runReminders(db, { now: at("2026-12-08"), origin: "https://app.test", fetch: meta, mail: mailbox().mail });
  assert.equal(calls, 1, "com uma vaga na cota, a etapa sai");
  const [row] = await db.select().from(reminderLog).where(eq(reminderLog.messageId, "wamid.novo"));
  assert.equal(row.via, "plataforma");
});

function fakeMeta(templateStatus: string) {
  const calls: { url: string; method: string; auth: string; body: string }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", auth: String((init?.headers as Record<string, string> | undefined)?.Authorization ?? ""), body: String(init?.body ?? "") });
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
    if (url.includes("/oauth/access_token")) return json({ access_token: "tok-da-loja" });
    if (url.endsWith("/subscribed_apps") || url.endsWith("/register")) return json({ success: true });
    if (url.includes("fields=display_phone_number")) return json({ display_phone_number: "+55 11 98877-1020" });
    if (url.endsWith("/message_templates")) return json({ id: "tpl", status: "PENDING" });
    if (url.includes("/message_templates?")) return json({ data: [{ name: "lembrete_cobranca", language: "pt_BR", status: templateStatus }] });
    if (url.endsWith("/messages")) return json({ messages: [{ id: "wamid.loja" }] });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("número do lojista: conecta pela Meta, espera o template ser aprovado e então envia do número dele, sem cota", async () => {
  const { db, org } = await world("integrado");
  await saveSignupSettings(db, { appId: "123456", configId: "654321", appSecret: "segredo-app" }, "teste");
  const pending = fakeMeta("PENDING");
  await connectWhatsApp(db, org, { code: "codigo", wabaId: "900001", phoneNumberId: "800001", coexistence: false }, { fetch: pending.fetchImpl, now: at("2026-12-06") });
  assert.ok(pending.calls[0].url.includes("client_id=123456") && pending.calls[0].url.includes("client_secret=segredo-app") && pending.calls[0].url.includes("code=codigo"));
  assert.ok(pending.calls.some((call) => call.url.endsWith("/800001/register") && call.method === "POST"), "número novo é registrado");
  assert.ok(pending.calls.some((call) => call.url.endsWith("/900001/subscribed_apps")));
  const template = pending.calls.find((call) => call.url.endsWith("/900001/message_templates"));
  assert.match(template?.body ?? "", /"category":"UTILITY"/);
  assert.deepEqual(await whatsAppAccountView(db, org), { connected: true, displayPhone: "+55 11 98877-1020", templateStatus: "pendente", connectedAt: at("2026-12-06").toISOString() });
  assert.doesNotMatch(JSON.stringify(await db.select().from(whatsappAccounts)), /tok-da-loja/, "o token fica cifrado");

  await spendPlatformQuota(db, org, PLATFORM_MONTHLY_QUOTA);
  await runReminders(db, { now: at("2026-12-07"), origin: "https://app.test", fetch: pending.fetchImpl, mail: mailbox().mail });
  assert.ok(!pending.calls.some((call) => call.url.endsWith("/messages")), "template em análise: não envia");

  const approved = fakeMeta("APPROVED");
  await runReminders(db, { now: at("2026-12-08"), origin: "https://app.test", fetch: approved.fetchImpl, mail: mailbox().mail });
  const send = approved.calls.find((call) => call.url.endsWith("/messages"));
  assert.ok(send, "aprovado, envia mesmo com a cota da plataforma esgotada");
  assert.ok(send.url.includes("/800001/messages") && send.auth === "Bearer tok-da-loja");
  const [row] = await db.select().from(reminderLog).where(eq(reminderLog.messageId, "wamid.loja"));
  assert.equal(row.via, "loja");
  const view = await whatsAppAccountView(db, org);
  assert.equal(view.connected ? view.templateStatus : null, "aprovado");
});

test("número do lojista: em coexistência com o app WhatsApp Business o número não é registrado de novo, e no Gestão ele não é usado", async () => {
  const { db, org } = await world("gestao");
  await saveSignupSettings(db, { appId: "123456", configId: "654321", appSecret: "segredo-app" }, "teste");
  const meta = fakeMeta("APPROVED");
  await connectWhatsApp(db, org, { code: "codigo", wabaId: "900002", phoneNumberId: "800002", coexistence: true }, { fetch: meta.fetchImpl, now: at("2026-12-06") });
  assert.ok(!meta.calls.some((call) => call.url.endsWith("/register")));
  await runReminders(db, { now: at("2026-12-07"), origin: "https://app.test", fetch: meta.fetchImpl, mail: mailbox().mail });
  assert.ok(!meta.calls.some((call) => call.url.endsWith("/messages")), "Gestão ativo não envia pelo número próprio");
});

test("boas-vindas: texto com o nome, a empresa, o plano e o desconto da campanha", () => {
  const email = welcomeEmail({ name: "Ana Paula Souza", company: "Doces da Ana", planCode: "integrado", fullCents: 3990, discountPercent: 50, discountMonths: 3, origin: "https://app.test" });
  assert.equal(email.subject, "Bem-vindo ao RecebeFácil, Ana! O plano Integrado da Doces da Ana está ativo");
  assert.match(email.text, /R\$\s19,95 por mês nas 3 primeiras mensalidades, com 50% de desconto\. Depois, R\$\s39,90 por mês\./);
  assert.match(email.text, /https:\/\/app\.test\/configuracoes#whatsapp/);
  assert.match(email.html, /Doces da Ana/);
});

test("boas-vindas: sai uma vez para os administradores ativos; sem envio, fica liberado para tentar de novo", async () => {
  const { db, org } = await world("integrado");
  await db.insert(members).values([
    { id: "m1", organizationId: org, name: "Ana", email: "ana@doces.com", role: "administrador", active: true },
    { id: "m2", organizationId: org, name: "Bia", email: "bia@doces.com", role: "vendedor", active: true },
  ]);
  assert.equal(await sendWelcome(db, org, { origin: "https://app.test", mail: mailbox(true).mail }), false);
  const box = mailbox();
  assert.equal(await sendWelcome(db, org, { origin: "https://app.test", mail: box.mail }), true);
  assert.deepEqual(box.sent.map((mail) => mail.to), ["ana@doces.com"]);
  assert.equal(await sendWelcome(db, org, { origin: "https://app.test", mail: box.mail }), false, "a segunda vez não repete");
  assert.equal(box.sent.length, 1);
});
