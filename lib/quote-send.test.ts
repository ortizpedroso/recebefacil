import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import type { LineInput, QuoteInput } from "./quote";
import { deleteQuote, loadQuote, requestAdjustment } from "./quotes";
import { toQuoteInput } from "./quote-form";
import { mixesKinds } from "./quote";
import { quoteShareText, saveLinesToCatalog, submitQuote } from "./quote-send";
import { catalogItems, clients, quotes, subscriptions } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";

const TODAY = "2026-12-05";
const ORIGIN = "https://app.exemplo.com.br";
const line = (over: Partial<LineInput> = {}): LineInput => ({ catalogItemId: null, description: "Instalação split 12.000 BTU", includes: "Fixação e teste", kind: "mao_de_obra", quantity: 1, unitCents: 85_000, removable: false, ...over });
const input = (over: Partial<QuoteInput> = {}): QuoteInput => ({ clientId: "", contactLabel: "", contactPhone: "(11) 98877-1020", quotedOn: TODAY, validUntil: "2026-12-15", serviceStart: "", serviceEnd: "", paymentKind: "antecipado", notIncluded: "", notes: "", lines: [line()], ...over });

async function setup() {
  const db = await testDatabase();
  const id = await addOrganization(db, "org-send");
  await db.insert(subscriptions).values({ id: "sub-send", organizationId: id, planCode: "integrado", status: "ativa", trialEndsOn: "2026-01-01", periodEndsOn: "2099-01-01" });
  return { db, org: { id, viewerKey: `test:${id}`, timezone: "America/Sao_Paulo" } };
}

test("a linha nova guardada vira item do cadastro, e o mesmo nome não cria um segundo", async () => {
  const { db, org } = await setup();
  const first = await saveLinesToCatalog(db, org.id, [line({ saveToCatalog: true })]);
  const [saved] = await db.select().from(catalogItems).where(eq(catalogItems.organizationId, org.id));
  assert.deepEqual([saved.name, saved.kind, saved.priceCents, saved.description], ["Instalação split 12.000 BTU", "servico", 85_000, "Fixação e teste"]);
  assert.equal(first[0].catalogItemId, saved.id);
  const again = await saveLinesToCatalog(db, org.id, [line({ description: "  instalação SPLIT 12.000 btu ", saveToCatalog: true })]);
  assert.equal((await db.select().from(catalogItems).where(eq(catalogItems.organizationId, org.id))).length, 1);
  assert.equal(again[0].catalogItemId, saved.id);
});

test("sem marcar, ou já ligada ao cadastro, a linha não cria item; material vira produto", async () => {
  const { db, org } = await setup();
  await saveLinesToCatalog(db, org.id, [line(), line({ description: "Já do cadastro", catalogItemId: "x", saveToCatalog: true })]);
  assert.equal((await db.select().from(catalogItems).where(eq(catalogItems.organizationId, org.id))).length, 0);
  await saveLinesToCatalog(db, org.id, [line({ description: "Tubo de cobre", kind: "material", saveToCatalog: true })]);
  assert.equal((await db.select().from(catalogItems))[0].kind, "produto");
});

test("enviar de uma vez cria, marca como enviado e devolve o WhatsApp com a mensagem e o link", async () => {
  const { db, org } = await setup();
  const result = await submitQuote(db, org, input({ contactLabel: "Maria do Instagram" }), { send: true, today: TODAY, origin: ORIGIN });
  assert.equal(result.sent, true);
  assert.equal((await loadQuote(db, result.id, TODAY))!.status, "enviado");
  assert.match(result.link, new RegExp(`^${ORIGIN}/o/`));
  const url = new URL(result.whatsappUrl!);
  assert.equal(url.pathname, "/5511988771020");
  assert.match(url.searchParams.get("text")!, /^Olá, Maria! Segue o orçamento ORC-0001 de Empresa de Teste\. Veja o que está incluído e aprove por aqui: /);
});

test("salvar só como rascunho não envia nem devolve WhatsApp", async () => {
  const { db, org } = await setup();
  const result = await submitQuote(db, org, input(), { send: false, today: TODAY, origin: ORIGIN });
  assert.deepEqual([result.sent, result.whatsappUrl], [false, null]);
  assert.equal((await loadQuote(db, result.id, TODAY))!.status, "rascunho");
});

test("sem WhatsApp o orçamento é enviado mesmo assim, só que sem o atalho", async () => {
  const { db, org } = await setup();
  const result = await submitQuote(db, org, input({ contactPhone: "" }), { send: true, today: TODAY, origin: ORIGIN });
  assert.deepEqual([result.sent, result.whatsappUrl], [true, null]);
});

test("cliente cadastrado usa o WhatsApp do cadastro", async () => {
  const { db, org } = await setup();
  const client = await addClient(db, org.id, "Ana Souza");
  await db.update(clients).set({ whatsapp: "(21) 99999-0000" }).where(eq(clients.id, client));
  const result = await submitQuote(db, org, input({ clientId: client, contactPhone: "" }), { send: true, today: TODAY, origin: ORIGIN });
  assert.equal(new URL(result.whatsappUrl!).pathname, "/5521999990000");
  assert.match(new URL(result.whatsappUrl!).searchParams.get("text")!, /^Olá, Ana!/);
});

test("plano vencido: o orçamento fica salvo como rascunho e o motivo volta, sem perder o que foi digitado", async () => {
  const { db, org } = await setup();
  await db.update(subscriptions).set({ status: "cancelada", periodEndsOn: "2026-01-01" }).where(eq(subscriptions.organizationId, org.id));
  const result = await submitQuote(db, org, input(), { send: true, today: TODAY, origin: ORIGIN });
  assert.equal(result.sent, false);
  assert.ok(result.sendError);
  assert.equal((await loadQuote(db, result.id, TODAY))!.status, "rascunho");
});

test("reenviar depois de um pedido de ajuste publica a versão nova e a mensagem avisa a versão", async () => {
  const { db, org } = await setup();
  const first = await submitQuote(db, org, input(), { send: true, today: TODAY, origin: ORIGIN });
  await requestAdjustment(db, first.id, "Tire o suporte");
  const second = await submitQuote(db, org, input({ lines: [line({ unitCents: 80_000 })] }), { quoteId: first.id, send: true, today: TODAY, origin: ORIGIN });
  assert.equal(second.sent, true);
  const view = (await loadQuote(db, first.id, TODAY))!;
  assert.deepEqual([view.revision, view.totalCents, view.adjustmentAt], [2, 80_000, null]);
  assert.match(new URL(second.whatsappUrl!).searchParams.get("text")!, /Atualizei o orçamento ORC-0001 .* versão 2/);
});

test("a mensagem sem nome não começa com vírgula solta", () => {
  assert.match(quoteShareText({ name: "", code: "ORC-0001", company: "Loja", link: "https://x/o/1", revision: 1 }), /^Olá! Segue o orçamento/);
});

test("excluir apaga o orçamento e os itens, e aprovado não pode ser excluído", async () => {
  const { db, org } = await setup();
  const draft = await submitQuote(db, org, input(), { send: false, today: TODAY, origin: ORIGIN });
  await deleteQuote(db, org.id, draft.id);
  assert.equal(await loadQuote(db, draft.id, TODAY), null);
  const sent = await submitQuote(db, org, input(), { send: true, today: TODAY, origin: ORIGIN });
  await deleteQuote(db, org.id, sent.id);
  assert.equal(await loadQuote(db, sent.id, TODAY), null);
  const kept = await submitQuote(db, org, input(), { send: true, today: TODAY, origin: ORIGIN });
  await db.update(quotes).set({ status: "aprovado" }).where(eq(quotes.id, kept.id));
  await assert.rejects(deleteQuote(db, org.id, kept.id), /virou venda/);
});

test("editar um enviado sem pedido de ajuste publica a versão 2 e zera a visualização", async () => {
  const { db, org } = await setup();
  const first = await submitQuote(db, org, input(), { send: true, today: TODAY, origin: ORIGIN });
  const second = await submitQuote(db, org, input({ lines: [line({ unitCents: 70_000 })] }), { quoteId: first.id, send: true, today: TODAY, origin: ORIGIN });
  assert.equal(second.sent, true);
  const view = (await loadQuote(db, first.id, TODAY))!;
  assert.deepEqual([view.status, view.revision, view.totalCents], ["enviado", 2, 70_000]);
});

test("editar um enviado vencido exige uma validade nova", async () => {
  const { db, org } = await setup();
  const first = await submitQuote(db, org, input({ validUntil: "2026-12-06" }), { send: true, today: TODAY, origin: ORIGIN });
  await assert.rejects(submitQuote(db, org, input({ validUntil: "2026-12-06" }), { quoteId: first.id, send: true, today: "2026-12-20", origin: ORIGIN }), /validade/i);
});

test("toda linha do formulário sai como removível pelo cliente", () => {
  const form = { clientId: "", contactLabel: "", contactPhone: "", quotedOn: TODAY, validUntil: "2026-12-15", serviceStart: "", serviceEnd: "", paymentKind: "antecipado" as const, notIncluded: "", notes: "", lines: [{ catalogItemId: null, description: "Instalação", includes: "", kind: "mao_de_obra" as const, quantity: "1", unit: "850,00", removable: false }] };
  assert.equal(toQuoteInput(form).lines[0].removable, true);
});

test("o tipo do item só aparece quando o orçamento mistura tipos", () => {
  const labor = { kind: "mao_de_obra" as const };
  assert.equal(mixesKinds([labor, labor, labor]), false);
  assert.equal(mixesKinds([labor, { kind: "material" as const }]), true);
  assert.equal(mixesKinds([]), false);
});
