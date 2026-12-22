import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { scheduleCartRecovery, processCartRecovery } from "./cart-recovery";
import { createSale } from "./ledger";
import { cents } from "./money";
import { charges, clients, outboxEvents, whatsappCreditEntries, whatsappMessages } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";
import { handleWhatsAppWebhook } from "./whatsapp";
import {
  confirmCreditOrder, createCreditOrder, creditBalances, grantAutomationCredits, grantCredits,
  maintainWhatsAppCredits, saveWhatsAppSettings,
} from "./whatsapp-credits";
import { inBusinessHours, nextBusinessTime, queueWhatsAppMessage, sendQueuedWhatsApp } from "./whatsapp-send";

const NOW = new Date("2026-12-22T15:00:00Z"); // 12h em São Paulo
const ENV = { WHATSAPP_ACCESS_TOKEN: "token-teste", WHATSAPP_PHONE_NUMBER_ID: "123456" };

async function setup() {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-4b");
  const client = await addClient(db, org, "Ana Cliente");
  await saveWhatsAppSettings(db, org, {
    enabled: true, recoveryEnabled: true, senderMode: "plataforma",
    templateMarketing: "recuperacao_carrinho", templateUtility: "aviso_pagamento", templateService: "atendimento_cliente",
    dailyCap: 200,
  }, NOW);
  return { db, org, client };
}

const okFetch = (id = "wamid.1") => (async () => new Response(JSON.stringify({ messages: [{ id }] }), { status: 200 })) as typeof fetch;

test("créditos: pedido pendente não credita, confirmação credita 12 meses e automação não acumula", async () => {
  const { db, org } = await setup();
  const order = await createCreditOrder(db, org, "marketing-100", NOW);
  assert.equal((await creditBalances(db, org, NOW)).marketing.available, 0);
  await confirmCreditOrder(db, order.id, "pay-1", NOW);
  await confirmCreditOrder(db, order.id, "pay-1", NOW);
  assert.equal((await creditBalances(db, org, NOW)).marketing.available, 100);
  await grantAutomationCredits(db, org, "2026-12", NOW);
  await grantAutomationCredits(db, org, "2026-12", NOW);
  const balances = await creditBalances(db, org, NOW);
  assert.equal(balances.marketing.available, 150);
  assert.equal(balances.atendimento.available, 200);
  assert.equal((await creditBalances(db, org, new Date("2027-01-02T15:00:00Z"))).atendimento.available, 0);
});

test("envio: sem saldo não envia, com saldo reserva e só consome na entrega do webhook", async () => {
  const { db, org, client } = await setup();
  let calls = 0;
  const countingFetch = (async () => { calls += 1; return new Response(JSON.stringify({ messages: [{ id: "wamid.sem" }] }), { status: 200 }); }) as typeof fetch;
  const noBalance = await queueWhatsAppMessage(db, { organizationId: org, clientId: client, kind: "marketing", purpose: "teste", to: "(11) 98877-1020", parameters: ["Ana"], dedupeKey: "sem-saldo", now: NOW });
  await sendQueuedWhatsApp(db, noBalance, { now: NOW, fetch: countingFetch, env: ENV });
  assert.equal(calls, 0);
  assert.equal((await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, noBalance)))[0].status, "sem_saldo");

  await grantCredits(db, { organizationId: org, kind: "marketing", quantity: 2, source: "teste", sourceKey: "teste-2", expiresAt: new Date("2027-12-22T15:00:00Z"), now: NOW });
  const messageId = await queueWhatsAppMessage(db, { organizationId: org, clientId: client, kind: "marketing", purpose: "teste", to: "(11) 98877-1020", parameters: ["Ana"], dedupeKey: "com-saldo", now: NOW });
  await sendQueuedWhatsApp(db, messageId, { now: NOW, fetch: okFetch("wamid.ok"), env: ENV });
  let balances = await creditBalances(db, org, NOW);
  assert.equal(balances.marketing.available, 1);
  assert.equal(balances.marketing.reserved, 1);
  assert.equal(balances.marketing.consumed, 0);

  const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: "wamid.ok", status: "delivered" }] } }] }] });
  const response = await handleWhatsAppWebhook(new Request("https://exemplo.com/api/webhooks/whatsapp", { method: "POST", body }), { db, now: NOW });
  assert.equal(response.status, 200);
  balances = await creditBalances(db, org, NOW);
  assert.equal(balances.marketing.reserved, 0);
  assert.equal(balances.marketing.consumed, 1);
  assert.equal((await db.select().from(whatsappMessages).where(eq(whatsappMessages.id, messageId)))[0].status, "entregue");
});

test("falha da Meta libera a reserva e opt-out por resposta desliga o cliente", async () => {
  const { db, org, client } = await setup();
  await grantCredits(db, { organizationId: org, kind: "utilidade", quantity: 1, source: "teste", sourceKey: "util-1", expiresAt: new Date("2027-12-22T15:00:00Z"), now: NOW });
  const messageId = await queueWhatsAppMessage(db, { organizationId: org, clientId: client, kind: "utilidade", purpose: "aviso", to: "(11) 98877-1020", parameters: ["Ana"], dedupeKey: "falha", now: NOW });
  const failFetch = (async () => new Response(JSON.stringify({ error: { message: "template pausado" } }), { status: 400 })) as typeof fetch;
  await assert.rejects(() => sendQueuedWhatsApp(db, messageId, { now: NOW, fetch: failFetch, env: ENV }), /template pausado/);
  const balances = await creditBalances(db, org, NOW);
  assert.equal(balances.utilidade.available, 1);
  assert.equal(balances.utilidade.reserved, 0);

  const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "999" }, messages: [{ from: "5511988771020", text: { body: "PARAR" } }] } }] }] });
  await handleWhatsAppWebhook(new Request("https://exemplo.com/api/webhooks/whatsapp", { method: "POST", body }), { db, now: NOW });
  assert.equal((await db.select().from(clients).where(eq(clients.id, client)))[0].optOutWhatsapp, true);
});

test("expiração, aviso de 30 dias e horário comercial", async () => {
  const { db, org } = await setup();
  await grantCredits(db, { organizationId: org, kind: "marketing", quantity: 5, source: "teste", sourceKey: "vence-logo", expiresAt: new Date("2027-01-10T15:00:00Z"), now: NOW });
  assert.deepEqual(await maintainWhatsAppCredits(db, NOW), { expired: 0, warnings: 1 });
  assert.deepEqual(await maintainWhatsAppCredits(db, NOW), { expired: 0, warnings: 0 });
  assert.equal((await db.select().from(outboxEvents)).filter((e) => e.topic === "whatsapp.creditos.aviso_expiracao").length, 1);
  assert.deepEqual(await maintainWhatsAppCredits(db, new Date("2027-01-11T15:00:00Z")), { expired: 5, warnings: 0 });
  assert.equal((await creditBalances(db, org, NOW)).marketing.available, 0);
  assert.equal(inBusinessHours(NOW, "America/Sao_Paulo"), true);
  assert.equal(inBusinessHours(new Date("2026-12-23T02:00:00Z"), "America/Sao_Paulo"), false);
  assert.equal(nextBusinessTime(new Date("2026-12-23T02:00:00Z"), "America/Sao_Paulo").toISOString(), "2026-12-23T11:00:00.000Z");
  assert.ok((await db.select().from(whatsappCreditEntries)).some((e) => e.entryKind === "expiracao"));
});

test("recuperação WhatsApp entra na agenda sem duplicar e para ao pagar", async () => {
  const { db, org, client } = await setup();
  await db.update(clients).set({ email: "ana@exemplo.com" }).where(eq(clients.id, client));
  await grantCredits(db, { organizationId: org, kind: "marketing", quantity: 10, source: "teste", sourceKey: "rec-10", expiresAt: new Date("2027-12-22T15:00:00Z"), now: NOW });
  const saleId = await createSale(db, org, { clientId: client, soldOn: "2026-12-22", discountCents: cents(0), notes: "", mode: "avista", entryCents: cents(0), installmentCount: 1, firstDue: "2026-12-22", periodicity: "mensal", method: "Pix", makeContract: false, source: "link", items: [{ catalogItemId: null, description: "Curso", kind: "produto", quantity: 1, unitCents: cents(29700) }] } as Parameters<typeof createSale>[2]);
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  await scheduleCartRecovery(db, { organizationId: org, chargeId: charge.id, saleId, now: NOW });
  const events = await db.select().from(outboxEvents);
  assert.equal(events.filter((e) => e.topic === "carrinho.recuperacao").length, 4);
  assert.equal(events.filter((e) => e.topic === "carrinho.recuperacao.whatsapp").length, 2);
  let whatsCalls = 0;
  await processCartRecovery(db, {
    now: new Date(NOW.getTime() + 4 * 3600_000), origin: "https://loja.exemplo.com", env: ENV,
    mail: { send: async () => undefined } as never,
    fetch: (async () => { whatsCalls += 1; return new Response(JSON.stringify({ messages: [{ id: `wamid.rec${whatsCalls}` }] }), { status: 200 }); }) as typeof fetch,
  });
  await processCartRecovery(db, {
    now: new Date(NOW.getTime() + 25 * 3600_000), origin: "https://loja.exemplo.com", env: ENV,
    mail: { send: async () => undefined } as never,
    fetch: (async () => { whatsCalls += 1; return new Response(JSON.stringify({ messages: [{ id: `wamid.rec${whatsCalls}` }] }), { status: 200 }); }) as typeof fetch,
  });
  assert.equal(whatsCalls, 2);
  assert.equal((await db.select().from(whatsappMessages)).filter((m) => m.purpose === "recuperacao_carrinho" && m.status === "enviado").length, 2);
});
