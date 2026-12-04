process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { clients, organizations, subscriptions } from "./schema";
import { listReminders, runReminders } from "./reminder";
import { saveWhatsAppSettings } from "./platform-settings";
import { addClient, addOrganization, testDatabase } from "./test-support";
import { createCharge } from "./ledger";
import { cents } from "./money";
import { handleWhatsAppWebhook, verifyWhatsAppWebhook, whatsAppNumber, validWhatsApp } from "./whatsapp";

const APP_SECRET = "segredo-do-app-da-meta";
const VERIFY = "token-de-verificacao";
const at = (day: string) => new Date(`${day}T15:00:00Z`);
const sign = (raw: string, secret = APP_SECRET) => `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
const post = (raw: string, signature?: string) =>
  new Request("http://localhost/api/webhooks/whatsapp", { method: "POST", headers: signature ? { "x-hub-signature-256": signature } : {}, body: raw });
const statusBody = (id: string, status: string) =>
  JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id, status, errors: [{ title: "Falha" }] }] } }] }] });

test("número do WhatsApp: 10 a 13 dígitos e DDI 55", () => {
  assert.equal(validWhatsApp("(92) 3333-4444"), true);
  assert.equal(validWhatsApp("(92) 3333-444"), false);
  assert.equal(validWhatsApp("55 92 98888-1001"), true);
  assert.equal(validWhatsApp("+55 (92) 98888-10011"), false);
  assert.equal(whatsAppNumber("(92) 98888-1001"), "5592988881001");
  assert.equal(whatsAppNumber("55 92 98888-1001"), "5592988881001");
});

test("webhook da Meta: verificação GET, assinatura e falha que reentra no retry", async (t) => {
  const db = await testDatabase();
  await saveWhatsAppSettings(db, { accessToken: "tok", phoneNumberId: "12345678", appSecret: APP_SECRET, verifyToken: VERIFY }, "teste");

  await t.test("GET devolve o hub.challenge só com subscribe e o verify token certo", async () => {
    const get = (query: string) => verifyWhatsAppWebhook(new Request(`http://localhost/api/webhooks/whatsapp?${query}`), { db });
    const ok = await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=abc123`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "abc123");
    assert.equal((await get(`hub.mode=subscribe&hub.verify_token=errado&hub.challenge=abc123`)).status, 403);
    assert.equal((await get(`hub.mode=unsubscribe&hub.verify_token=${VERIFY}&hub.challenge=abc123`)).status, 403);
    assert.equal((await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}`)).status, 403);
  });

  await t.test("POST exige X-Hub-Signature-256 válido quando o segredo do app está configurado", async () => {
    const raw = statusBody("wamid.X", "delivered");
    assert.equal((await handleWhatsAppWebhook(post(raw), { db, now: new Date() })).status, 401);
    assert.equal((await handleWhatsAppWebhook(post(raw, sign(raw, "outro-segredo")), { db, now: new Date() })).status, 401);
    assert.equal((await handleWhatsAppWebhook(post(raw, sign(raw)), { db, now: new Date() })).status, 200);
    assert.equal((await handleWhatsAppWebhook(post("{", sign("{")), { db, now: new Date() })).status, 400);
  });

  await t.test("status failed do webhook volta a 'pendente' e é reenviado; na terceira tentativa vira 'falhou'", async () => {
    const org = await addOrganization(db, "org-whatsapp-failed");
    await db.update(organizations).set({ lateFineBp: 200, lateInterestMonthlyBp: 100 }).where(eq(organizations.id, org));
    await db.insert(subscriptions).values({ id: "sub-w", organizationId: org, planCode: "gestao", status: "ativa", trialEndsOn: "2026-01-01", periodEndsOn: "2099-01-01" });
    const client = await addClient(db, org, "Maria Souza");
    await db.update(clients).set({ whatsapp: "(92) 98888-1001" }).where(eq(clients.id, client));
    await createCharge(db, org, { clientId: client, amountCents: cents(10_000), dueOn: "2026-12-10", method: "Pix" });
    let sequence = 0;
    const calls: string[] = [];
    const fetchImpl = (async () => {
      sequence += 1;
      calls.push(`wamid.W${sequence}`);
      return new Response(JSON.stringify({ messages: [{ id: `wamid.W${sequence}` }] }), { status: 200 });
    }) as typeof fetch;
    const run = (day: string) => runReminders(db, { now: at(day), origin: "https://x.test", fetch: fetchImpl });
    const fail = async (id: string) => {
      const raw = statusBody(id, "failed");
      assert.equal((await handleWhatsAppWebhook(post(raw, sign(raw)), { db, now: new Date() })).status, 200);
    };

    await run("2026-12-07");
    assert.equal((await listReminders(db, org))[0].status, "enviado");
    await fail("wamid.W1");
    assert.deepEqual((await listReminders(db, org)).map((row) => [row.status, row.attempts]), [["pendente", 1]]);
    await run("2026-12-08");
    assert.deepEqual((await listReminders(db, org)).map((row) => [row.status, row.attempts, row.messageId]), [["enviado", 2, "wamid.W2"]]);
    await fail("wamid.W2");
    await run("2026-12-09");
    assert.deepEqual((await listReminders(db, org)).map((row) => [row.status, row.attempts, row.messageId]), [["enviado", 3, "wamid.W3"]]);
    await fail("wamid.W3");
    assert.deepEqual((await listReminders(db, org)).map((row) => [row.status, row.attempts]), [["falhou", 3]], "esgotou as 3 tentativas");
    await run("2026-12-09");
    assert.equal(calls.length, 3, "nunca uma quarta tentativa");
  });

  await t.test("sem WhatsApp configurado a rotina deixa o lembrete 'pendente' com attempts 0, não chama a Meta e envia depois de configurar", async () => {
    const empty = await testDatabase();
    const org = await addOrganization(empty, "org-whatsapp-unconfigured");
    await empty.insert(subscriptions).values({ id: "sub-u", organizationId: org, planCode: "gestao", status: "ativa", trialEndsOn: "2026-01-01", periodEndsOn: "2099-01-01" });
    const client = await addClient(empty, org, "Ana Lima");
    await createCharge(empty, org, { clientId: client, amountCents: cents(10_000), dueOn: "2026-12-10", method: "Pix" });
    let called = 0;
    const fetchImpl = (async () => {
      called += 1;
      return new Response("{}");
    }) as typeof fetch;
    const report = await runReminders(empty, { now: at("2026-12-07"), origin: "https://x.test", fetch: fetchImpl });
    assert.deepEqual(report, { generated: 1, sent: 0, failed: 1, emailed: 0 });
    assert.equal(called, 0);
    assert.deepEqual((await listReminders(empty, org)).map((row) => [row.status, row.attempts]), [["pendente", 0]], "NOT_CONFIGURED é retryável: não fica falhou");
    await runReminders(empty, { now: at("2026-12-08"), origin: "https://x.test", fetch: fetchImpl });
    assert.equal(called, 0, "ainda sem configuração, nada vai à Meta");
    assert.deepEqual((await listReminders(empty, org)).map((row) => [row.status, row.attempts]), [["pendente", 0]]);

    await saveWhatsAppSettings(empty, { accessToken: "tok", phoneNumberId: "12345678", appSecret: APP_SECRET, verifyToken: VERIFY }, "teste");
    let sent = 0;
    const metaFetch = (async () => {
      sent += 1;
      return new Response(JSON.stringify({ messages: [{ id: "wamid.OK" }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const after = await runReminders(empty, { now: at("2026-12-08"), origin: "https://x.test", fetch: metaFetch });
    assert.equal(sent, 1, "configurado o WhatsApp, a etapa sai");
    assert.deepEqual(after, { generated: 0, sent: 1, failed: 0, emailed: 0 });
    assert.deepEqual((await listReminders(empty, org)).map((row) => [row.status, row.attempts]), [["enviado", 1]]);
  });
});
