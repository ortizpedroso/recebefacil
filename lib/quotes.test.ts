import assert from "node:assert/strict";
import test from "node:test";
import { asc, eq } from "drizzle-orm";
import { DomainError } from "./errors";
import { approveQuote, cancelQuote, createQuote, declineQuote, duplicateQuote, listQuotes, loadQuote, markViewed, sendQuote, updateQuote } from "./quotes";
import type { LineInput, PaymentKind, QuoteInput } from "./quote";
import { charges, quotes, sales } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";

const TODAY = "2026-12-05";
const labor: LineInput = { catalogItemId: null, description: "Instalação de ar-condicionado split 12.000 BTU", includes: "Fixação, vácuo e teste", kind: "mao_de_obra", quantity: 1, unitCents: 80_000, removable: false };
const pipe: LineInput = { catalogItemId: null, description: "Tubulação de cobre até 3 m", includes: "Cobre, isolante e fita", kind: "material", quantity: 1, unitCents: 30_001, removable: false };
const support: LineInput = { catalogItemId: null, description: "Suporte reforçado", includes: "", kind: "material", quantity: 1, unitCents: 10_000, removable: true };

function quoteInput(clientId: string, paymentKind: PaymentKind, overrides: Partial<QuoteInput> = {}): QuoteInput {
  return { clientId, quotedOn: TODAY, validUntil: "2026-12-15", serviceStart: "2026-12-20", serviceEnd: "2026-12-20", paymentKind, notIncluded: "Obra civil", notes: "", lines: [labor, pipe, support], ...overrides };
}

async function setup() {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-q");
  const client = await addClient(db, org, "Ana");
  return { db, org, client };
}

async function sent(kind: PaymentKind, overrides: Partial<QuoteInput> = {}) {
  const { db, org, client } = await setup();
  const id = await createQuote(db, org, quoteInput(client, kind, overrides));
  await sendQuote(db, { id: org, viewerKey: `test:${org}`, timezone: "America/Sao_Paulo" }, id);
  const view = (await loadQuote(db, id, TODAY))!;
  return { db, org, id, view, all: view.lines.map((line) => line.id) };
}

const saleCharges = (db: Awaited<ReturnType<typeof setup>>["db"], saleId: string) => db.select().from(charges).where(eq(charges.saleId, saleId)).orderBy(asc(charges.dueOn), asc(charges.amountCents));

test("o orçamento nasce rascunho com código e total, e só envia depois", async () => {
  const { db, org, client } = await setup();
  const id = await createQuote(db, org, quoteInput(client, "antecipado"));
  const second = await createQuote(db, org, quoteInput(client, "antecipado"));
  const [a, b] = [(await loadQuote(db, id, TODAY))!, (await loadQuote(db, second, TODAY))!];
  assert.deepEqual([a.code, b.code], ["ORC-0001", "ORC-0002"]);
  assert.equal(a.status, "rascunho");
  assert.equal(a.totalCents, 120_001);
  await assert.rejects(() => approveQuote(db, id, { chosenIds: [], name: "Ana Souza", ip: "", agent: "", today: TODAY }), DomainError);
});

test("só rascunho pode ser editado, e o conteúdo enviado fica travado", async () => {
  const { db, org, client } = await setup();
  const id = await createQuote(db, org, quoteInput(client, "antecipado"));
  await updateQuote(db, org, id, quoteInput(client, "antecipado", { lines: [labor] }));
  assert.equal((await loadQuote(db, id, TODAY))!.totalCents, 80_000);
  await sendQuote(db, { id: org, viewerKey: `test:${org}`, timezone: "America/Sao_Paulo" }, id);
  await assert.rejects(() => updateQuote(db, org, id, quoteInput(client, "antecipado")), DomainError);
});

test("antecipado: aprovar cria uma venda à vista com uma cobrança do total, e o total sai dos itens marcados", async () => {
  const { db, id, view, all } = await sent("antecipado");
  const withoutSupport = all.filter((lineId) => lineId !== view.lines.find((line) => line.removable)!.id);
  const result = await approveQuote(db, id, { chosenIds: withoutSupport, name: "Ana Souza", ip: "1.2.3.4", agent: "Mozilla", today: TODAY });
  assert.equal(result.totalCents, 110_001);
  assert.equal(result.already, false);
  const rows = await saleCharges(db, result.saleId);
  assert.deepEqual(rows.map((row) => row.amountCents), [110_001]);
  const after = (await loadQuote(db, id, TODAY))!;
  assert.equal(after.status, "aprovado");
  assert.equal(after.totalCents, 110_001);
  assert.equal(after.acceptedName, "Ana Souza");
  assert.equal(after.lines.find((line) => line.removable)!.chosen, false);
});

test("metade: 50% vira cobrança de entrada hoje e o resto vence na entrega, somando o total", async () => {
  const { db, id, all } = await sent("metade");
  const result = await approveQuote(db, id, { chosenIds: all, name: "Ana Souza", ip: "", agent: "", today: TODAY });
  const rows = await saleCharges(db, result.saleId);
  assert.deepEqual(rows.map((row) => [row.dueOn, row.amountCents]), [[TODAY, 60_000], ["2026-12-20", 60_001]]);
  assert.equal(rows.reduce((sum, row) => sum + row.amountCents, 0), 120_001);
});

test("entrega: nada vence agora e a cobrança única vence na data de execução", async () => {
  const { db, id, all } = await sent("entrega");
  const result = await approveQuote(db, id, { chosenIds: all, name: "Ana Souza", ip: "", agent: "", today: TODAY });
  const rows = await saleCharges(db, result.saleId);
  assert.deepEqual(rows.map((row) => [row.dueOn, row.amountCents]), [["2026-12-20", 120_001]]);
  assert.match(result.sentence, /na entrega do serviço, até 20\/12\/2026/);
});

test("aprovar duas vezes devolve a mesma venda e não cria outra", async () => {
  const { db, org, id, all } = await sent("metade");
  const approve = () => approveQuote(db, id, { chosenIds: all, name: "Ana Souza", ip: "", agent: "", today: TODAY });
  const [first, second] = await Promise.all([approve(), approve()]);
  assert.equal(first.saleId, second.saleId);
  assert.deepEqual([first.already, second.already].sort(), [false, true]);
  const all_sales = await db.select().from(sales).where(eq(sales.organizationId, org));
  assert.equal(all_sales.length, 1);
});

test("orçamento vencido, recusado ou cancelado não vira venda", async () => {
  const expired = await sent("antecipado", { validUntil: "2026-12-06" });
  await assert.rejects(() => approveQuote(expired.db, expired.id, { chosenIds: expired.all, name: "Ana Souza", ip: "", agent: "", today: "2026-12-07" }), /venceu/);
  const declined = await sent("antecipado");
  await declineQuote(declined.db, declined.id);
  await assert.rejects(() => approveQuote(declined.db, declined.id, { chosenIds: declined.all, name: "Ana Souza", ip: "", agent: "", today: TODAY }), DomainError);
  const cancelled = await sent("antecipado");
  await cancelQuote(cancelled.db, cancelled.org, cancelled.id);
  await assert.rejects(() => approveQuote(cancelled.db, cancelled.id, { chosenIds: cancelled.all, name: "Ana Souza", ip: "", agent: "", today: TODAY }), DomainError);
});

test("o cliente não aprova sem nome nem sem nenhum item obrigatório ou escolhido", async () => {
  const { db, id, view } = await sent("antecipado", { lines: [support] });
  await assert.rejects(() => approveQuote(db, id, { chosenIds: [], name: "Ana Souza", ip: "", agent: "", today: TODAY }), /ao menos um item/);
  await assert.rejects(() => approveQuote(db, id, { chosenIds: view.lines.map((line) => line.id), name: "A", ip: "", agent: "", today: TODAY }), /nome completo/);
});

test("duplicar copia o conteúdo para um rascunho novo, com datas de hoje", async () => {
  const { db, org, id } = await sent("metade");
  const copy = await duplicateQuote(db, org, id, "2026-12-08");
  const view = (await loadQuote(db, copy, "2026-12-08"))!;
  assert.equal(view.status, "rascunho");
  assert.equal(view.code, "ORC-0002");
  assert.equal(view.quotedOn, "2026-12-08");
  assert.equal(view.validUntil, "2026-12-18");
  assert.equal(view.lines.length, 3);
  assert.equal(view.totalCents, 120_001);
});

test("a lista conta enviados, vistos, aprovados e quem já pagou, e outra empresa não aparece", async () => {
  const { db, org, id, all } = await sent("antecipado");
  await markViewed(db, id);
  await markViewed(db, id, new Date("2030-01-01"));
  const [first] = await db.select({ viewedAt: quotes.viewedAt }).from(quotes).where(eq(quotes.id, id));
  assert.ok(first.viewedAt && first.viewedAt < "2029");
  const approved = await approveQuote(db, id, { chosenIds: all, name: "Ana Souza", ip: "", agent: "", today: TODAY });
  const before = await listQuotes(db, org, TODAY);
  assert.deepEqual(before.counters, { sent: 1, viewed: 1, approved: 1, paid: 0 });
  assert.equal(before.rows[0].status, "aprovado");
  await db.update(sales).set({ status: "paga" }).where(eq(sales.id, approved.saleId));
  assert.equal((await listQuotes(db, org, TODAY)).counters.paid, 1);
  await addOrganization(db, "org-other");
  assert.equal((await listQuotes(db, "org-other", TODAY)).rows.length, 0);
});
