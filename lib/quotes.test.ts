import assert from "node:assert/strict";
import test from "node:test";
import { asc, eq } from "drizzle-orm";
import { DomainError } from "./errors";
import { approveQuote, cancelQuote, createQuote, declineQuote, deleteQuote, duplicateQuote, listQuotes, loadQuote, markQuoteLost, markViewed, requestAdjustment, saveQuoteDocument, sendQuote, setFollowupPaused, updateQuote } from "./quotes";
import type { LineInput, PaymentKind, QuoteInput } from "./quote";
import { charges, clients, quoteFollowups, quotes, sales } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";

const TODAY = "2026-12-05";
const labor: LineInput = { catalogItemId: null, description: "Instalação de ar-condicionado split 12.000 BTU", includes: "Fixação, vácuo e teste", kind: "mao_de_obra", quantity: 1, unitCents: 80_000, removable: false };
const pipe: LineInput = { catalogItemId: null, description: "Tubulação de cobre até 3 m", includes: "Cobre, isolante e fita", kind: "material", quantity: 1, unitCents: 30_001, removable: false };
const support: LineInput = { catalogItemId: null, description: "Suporte reforçado", includes: "", kind: "material", quantity: 1, unitCents: 10_000, removable: true };

function quoteInput(clientId: string, paymentKind: PaymentKind, overrides: Partial<QuoteInput> = {}): QuoteInput {
  return { clientId, contactLabel: "", contactPhone: "", quotedOn: TODAY, validUntil: "2026-12-15", serviceStart: "2026-12-20", serviceEnd: "2026-12-20", paymentKind, notIncluded: "Obra civil", notes: "", lines: [labor, pipe, support], ...overrides };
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

test("rascunho e enviado podem ser editados, e o enviado ganha uma versão nova", async () => {
  const { db, org, client } = await setup();
  const id = await createQuote(db, org, quoteInput(client, "antecipado"));
  await updateQuote(db, org, id, quoteInput(client, "antecipado", { lines: [labor] }));
  assert.equal((await loadQuote(db, id, TODAY))!.totalCents, 80_000);
  await sendQuote(db, { id: org, viewerKey: `test:${org}`, timezone: "America/Sao_Paulo" }, id);
  await updateQuote(db, org, id, quoteInput(client, "antecipado"), TODAY);
  assert.equal((await loadQuote(db, id, TODAY))!.revision, 2);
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

const guest = { phone: "(11) 98877-1020", email: "maria@exemplo.com.br" };

async function sentGuest(overrides: Partial<QuoteInput> = {}) {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-avulso");
  const id = await createQuote(db, org, quoteInput("", "antecipado", { contactLabel: "Maria do Instagram", ...overrides }));
  await sendQuote(db, { id: org, viewerKey: `test:${org}`, timezone: "America/Sao_Paulo" }, id);
  return { db, org, id, all: (await loadQuote(db, id, TODAY))!.lines.map((line) => line.id) };
}

const clientsOf = (db: Awaited<ReturnType<typeof setup>>["db"], org: string) => db.select().from(clients).where(eq(clients.organizationId, org));

test("avulso: o orçamento nasce e circula sem nenhum cliente cadastrado", async () => {
  const { db, org, id } = await sentGuest();
  const view = (await loadQuote(db, id, TODAY))!;
  assert.equal(view.clientId, null);
  assert.equal(view.clientName, "Maria do Instagram");
  assert.equal((await clientsOf(db, org)).length, 0);
  const { rows } = await listQuotes(db, org, TODAY);
  assert.equal(rows[0].clientName, "Maria do Instagram");
});

test("avulso: sem nome nem WhatsApp também vale, e a lista mostra Cliente avulso", async () => {
  const { db, org } = await sentGuest({ contactLabel: "" });
  assert.equal((await listQuotes(db, org, TODAY)).rows[0].clientName, "Cliente avulso");
});

test("avulso: aprovar cria o cadastro com o que a pessoa informou e a venda no nome dele", async () => {
  const { db, org, id, all } = await sentGuest();
  const result = await approveQuote(db, id, { chosenIds: all, name: "Maria Souza", contact: guest, ip: "1.1.1.1", agent: "x", today: TODAY });
  const [created] = await clientsOf(db, org);
  assert.equal(created.name, "Maria Souza");
  assert.equal(created.email, guest.email);
  assert.equal(created.whatsapp, guest.phone);
  assert.equal(created.document, "");
  const [sale] = await db.select().from(sales).where(eq(sales.id, result.saleId));
  assert.equal(sale.clientId, created.id);
  const [row] = await db.select().from(quotes).where(eq(quotes.id, id));
  assert.equal(row.clientId, created.id);
  assert.equal((await loadQuote(db, id, TODAY))!.clientName, "Maria Souza");
});

test("avulso: sem WhatsApp ou e-mail válido a aprovação não acontece e nada é cadastrado", async () => {
  const { db, org, id, all } = await sentGuest();
  const base = { chosenIds: all, name: "Maria Souza", ip: "", agent: "", today: TODAY };
  await assert.rejects(() => approveQuote(db, id, base), /WhatsApp/);
  await assert.rejects(() => approveQuote(db, id, { ...base, contact: { phone: "123", email: guest.email } }), /WhatsApp/);
  await assert.rejects(() => approveQuote(db, id, { ...base, contact: { phone: guest.phone, email: "maria" } }), /e-mail/);
  assert.equal((await clientsOf(db, org)).length, 0);
  assert.equal((await db.select().from(quotes).where(eq(quotes.id, id)))[0].status, "enviado");
});

test("avulso: aprovar duas vezes não cadastra duas vezes", async () => {
  const { db, org, id, all } = await sentGuest();
  const input = { chosenIds: all, name: "Maria Souza", contact: guest, ip: "", agent: "", today: TODAY };
  const first = await approveQuote(db, id, input);
  const second = await approveQuote(db, id, input);
  assert.equal(second.already, true);
  assert.equal(second.saleId, first.saleId);
  assert.equal((await clientsOf(db, org)).length, 1);
});

test("avulso: quem já é cliente com o mesmo e-mail e WhatsApp é reaproveitado, e só um dos dois não basta", async () => {
  const { db, org, id, all } = await sentGuest();
  const known = await addClient(db, org, "Maria Souza");
  await db.update(clients).set({ email: guest.email, whatsapp: "11988771020" }).where(eq(clients.id, known));
  await approveQuote(db, id, { chosenIds: all, name: "Maria S.", contact: guest, ip: "", agent: "", today: TODAY });
  assert.equal((await clientsOf(db, org)).length, 1);
  assert.equal((await db.select().from(quotes).where(eq(quotes.id, id)))[0].clientId, known);

  const other = await sentGuest();
  const stranger = await addClient(other.db, other.org, "Outra Pessoa");
  await other.db.update(clients).set({ email: guest.email, whatsapp: "11911112222" }).where(eq(clients.id, stranger));
  await approveQuote(other.db, other.id, { chosenIds: other.all, name: "Maria Souza", contact: guest, ip: "", agent: "", today: TODAY });
  assert.equal((await clientsOf(other.db, other.org)).length, 2);
});

test("avulso: duplicar leva o nome e o WhatsApp, e editar o rascunho troca para um cliente cadastrado", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-dup");
  const id = await createQuote(db, org, quoteInput("", "antecipado", { contactLabel: "Maria", contactPhone: "(11) 98877-1020" }));
  const copy = await duplicateQuote(db, org, id, TODAY);
  const view = (await loadQuote(db, copy, TODAY))!;
  assert.deepEqual([view.clientId, view.clientName, view.contactPhone], [null, "Maria", "(11) 98877-1020"]);
  const client = await addClient(db, org, "Ana");
  await updateQuote(db, org, id, quoteInput(client, "antecipado"));
  const registered = (await loadQuote(db, id, TODAY))!;
  assert.deepEqual([registered.clientId, registered.contactPhone], [client, ""]);
});

test("ajuste: o cliente pede, o orçamento trava para aprovar e o profissional reenvia no mesmo link com a versão nova", async () => {
  const { db, org, id, all } = await sent("antecipado");
  const view = (await loadQuote(db, id, TODAY))!;
  assert.equal(view.revision, 1);
  await markViewed(db, id);
  await requestAdjustment(db, id, "  Tire a tinta, eu já tenho. Inclua pincel.  ");
  const asked = (await loadQuote(db, id, TODAY))!;
  assert.deepEqual([asked.display, asked.adjustmentNote], ["ajuste", "Tire a tinta, eu já tenho. Inclua pincel."]);
  assert.equal((await listQuotes(db, org, TODAY)).rows[0].status, "ajuste");
  await assert.rejects(() => approveQuote(db, id, { chosenIds: all, name: "Ana Souza", ip: "", agent: "", today: TODAY }), /pediu um ajuste/);
  const client = (await db.select().from(quotes).where(eq(quotes.id, id)))[0].clientId!;
  await updateQuote(db, org, id, quoteInput(client, "antecipado", { lines: [labor, { ...pipe, description: "Pincel" }] }), TODAY);
  const again = (await loadQuote(db, id, TODAY))!;
  assert.deepEqual([again.display, again.revision, again.adjustmentAt, again.totalCents], ["enviado", 2, null, 110_001]);
  assert.equal((await db.select().from(quotes).where(eq(quotes.id, id)))[0].viewedAt, null);
  const done = await approveQuote(db, id, { chosenIds: again.lines.map((line) => line.id), revision: 2, name: "Ana Souza", ip: "", agent: "", today: TODAY });
  assert.equal(done.totalCents, 110_001);
});

test("ajuste: quem abriu a versão antiga não aprova a nova sem ver, e o pedido vazio ou depois de decidido é recusado", async () => {
  const { db, org, id, all } = await sent("antecipado");
  await assert.rejects(() => requestAdjustment(db, id, "   "), /o que você quer mudar/);
  await assert.rejects(() => requestAdjustment(db, id, "x".repeat(1001)), /1000/);
  await requestAdjustment(db, id, "Mais barato?");
  const client = (await db.select().from(quotes).where(eq(quotes.id, id)))[0].clientId!;
  await updateQuote(db, org, id, quoteInput(client, "antecipado"), TODAY);
  await assert.rejects(() => approveQuote(db, id, { chosenIds: all, revision: 1, name: "Ana Souza", ip: "", agent: "", today: TODAY }), /foi atualizado/);
  await cancelQuote(db, org, id);
  await assert.rejects(() => requestAdjustment(db, id, "Ainda dá?"), /não aceita mais/);
});

test("ajuste: orçamento vencido pode pedir um novo, e reenviar com a validade vencida é recusado", async () => {
  const { db, org, id } = await sent("antecipado", { validUntil: "2026-12-06" });
  const later = "2026-12-20";
  assert.equal((await loadQuote(db, id, later))!.display, "vencido");
  await requestAdjustment(db, id, "Venceu. Podem renovar?");
  const client = (await db.select().from(quotes).where(eq(quotes.id, id)))[0].clientId!;
  await assert.rejects(() => updateQuote(db, org, id, quoteInput(client, "antecipado", { validUntil: "2026-12-06" }), later), /validade já passou/);
  await updateQuote(db, org, id, quoteInput(client, "antecipado", { validUntil: "2026-12-30" }), later);
  assert.equal((await loadQuote(db, id, later))!.display, "enviado");
});

test("depois de aprovado, o conteúdo fica travado", async () => {
  const { db, org, id, all } = await sent("antecipado");
  const client = (await db.select().from(quotes).where(eq(quotes.id, id)))[0].clientId!;
  await approveQuote(db, id, { chosenIds: all, name: "Ana Souza", ip: "", agent: "", today: TODAY });
  await assert.rejects(() => updateQuote(db, org, id, quoteInput(client, "antecipado"), TODAY), DomainError);
});

test("CPF para a nota: depois de aprovar entra no cadastro, só se estiver vazio, e documento inválido é recusado", async () => {
  const { db, org, id, all } = await sentGuest();
  await assert.rejects(() => saveQuoteDocument(db, id, "39053344705"), /não encontrado/);
  await approveQuote(db, id, { chosenIds: all, name: "Maria Souza", contact: guest, ip: "", agent: "", today: TODAY });
  await assert.rejects(() => saveQuoteDocument(db, id, "111.111.111-11"), /inválido/);
  assert.equal(await saveQuoteDocument(db, id, "39053344705"), "saved");
  assert.equal((await clientsOf(db, org))[0].document, "390.533.447-05");
  assert.equal(await saveQuoteDocument(db, id, "11144477735"), "kept");
  assert.equal((await clientsOf(db, org))[0].document, "390.533.447-05");
});

test("enviar grava a âncora da retomada, e reenviar depois de um ajuste a reinicia", async () => {
  const { db, org, id } = await sent("antecipado");
  const first = (await loadQuote(db, id, TODAY))!;
  assert.ok(first.followupFrom);
  assert.equal(first.followupPausedAt, null);
  await sendQuote(db, { id: org, viewerKey: `test:${org}`, timezone: "America/Sao_Paulo" }, id);
  assert.equal((await loadQuote(db, id, TODAY))!.followupFrom, first.followupFrom);
  await requestAdjustment(db, id, "Tire o suporte.");
  await new Promise((resolve) => setTimeout(resolve, 5));
  await updateQuote(db, org, id, quoteInput((await loadQuote(db, id, TODAY))!.clientId!, "antecipado"), TODAY);
  const again = (await loadQuote(db, id, TODAY))!;
  assert.equal(again.revision, 2);
  assert.ok(again.followupFrom && again.followupFrom > first.followupFrom!);
});

test("declineQuote avisa que mudou só na primeira recusa e não sobrescreve o motivo depois", async () => {
  const a = await sent("antecipado");
  assert.equal(await declineQuote(a.db, a.id, { reason: "preco" }), true);
  assert.equal(await declineQuote(a.db, a.id, { reason: "prazo", note: "outra" }), false);
  const view = (await loadQuote(a.db, a.id, TODAY))!;
  assert.equal(view.declineReason, "preco");
  assert.equal(view.declineNote, "");
  await assert.rejects(markQuoteLost(a.db, a.org, a.id, { reason: "prazo" }), DomainError);
});

test("orçamento recusado reabre ao editar: volta para enviado, nova revisão, motivo apagado e aprovável de novo", async () => {
  const { db, org, id, all } = await sent("antecipado");
  const client = (await db.select().from(quotes).where(eq(quotes.id, id)))[0].clientId!;
  await declineQuote(db, id, { reason: "preco", note: "caro" }, new Date("2026-12-06T10:00:00Z"));
  await updateQuote(db, org, id, { ...quoteInput(client, "antecipado"), validUntil: "2026-12-31" }, TODAY);
  const view = (await loadQuote(db, id, TODAY))!;
  assert.deepEqual([view.status, view.revision, view.declineReason, view.declineNote, view.decidedAt, view.validUntil], ["enviado", 2, "", "", null, "2026-12-31"]);
  assert.ok(view.followupFrom);
  await assert.rejects(() => approveQuote(db, id, { chosenIds: all, revision: 1, name: "Ana Souza", ip: "", agent: "", today: TODAY }), /foi atualizado/);
  const again = (await loadQuote(db, id, TODAY))!;
  const done = await approveQuote(db, id, { chosenIds: again.lines.map((line) => line.id), revision: 2, name: "Ana Souza", ip: "", agent: "", today: TODAY });
  assert.ok(done.totalCents > 0);
});

test("recusado com a validade vencida não reabre, e aprovado e cancelado continuam travados", async () => {
  const a = await sent("antecipado");
  const client = (await a.db.select().from(quotes).where(eq(quotes.id, a.id)))[0].clientId!;
  await declineQuote(a.db, a.id, {});
  await assert.rejects(() => updateQuote(a.db, a.org, a.id, { ...quoteInput(client, "antecipado"), quotedOn: "2020-01-01", validUntil: "2020-01-02" }, TODAY), /validade já passou/);
  assert.equal((await loadQuote(a.db, a.id, TODAY))!.status, "recusado");
  const b = await sent("antecipado");
  await cancelQuote(b.db, b.org, b.id);
  const clientB = (await b.db.select().from(quotes).where(eq(quotes.id, b.id)))[0].clientId!;
  await assert.rejects(() => updateQuote(b.db, b.org, b.id, quoteInput(clientB, "antecipado"), TODAY), /não pode mais ser editado/);
});

test("recusa grava o motivo e a nota, descarta motivo desconhecido e aceita sem nada", async () => {
  const a = await sent("antecipado");
  await declineQuote(a.db, a.id, { reason: "preco", note: "  Achei acima do mercado  " }, new Date("2026-12-06T10:00:00Z"));
  const viewA = (await loadQuote(a.db, a.id, TODAY))!;
  assert.equal(viewA.status, "recusado");
  assert.equal(viewA.declineReason, "preco");
  assert.equal(viewA.declineNote, "Achei acima do mercado");
  assert.equal(viewA.decidedAt, "2026-12-06T10:00:00.000Z");
  const b = await sent("antecipado");
  await declineQuote(b.db, b.id, { reason: "inventado", note: 5 });
  const viewB = (await loadQuote(b.db, b.id, TODAY))!;
  assert.equal(viewB.declineReason, "");
  assert.equal(viewB.declineNote, "");
  assert.equal((await listQuotes(a.db, a.org, TODAY)).rows[0].declineReason, "preco");
});

test("marcar como perdido só vale para orçamento enviado e respeita a empresa", async () => {
  const { db, org, client } = await setup();
  const id = await createQuote(db, org, quoteInput(client, "antecipado"));
  await assert.rejects(() => markQuoteLost(db, org, id, { reason: "preco" }), DomainError);
  await sendQuote(db, { id: org, viewerKey: `test:${org}`, timezone: "America/Sao_Paulo" }, id);
  await assert.rejects(() => markQuoteLost(db, "outra-org", id, {}), DomainError);
  await markQuoteLost(db, org, id, { reason: "outro_fornecedor", note: "Fechou pelo WhatsApp" }, new Date("2026-12-07T09:00:00Z"));
  const view = (await loadQuote(db, id, TODAY))!;
  assert.equal(view.status, "recusado");
  assert.equal(view.declineReason, "outro_fornecedor");
  assert.equal(view.declineNote, "Fechou pelo WhatsApp");
  await assert.rejects(() => markQuoteLost(db, org, id, {}), DomainError);
});

test("pausar e retomar a retomada só mexe na pausa, e outra empresa não alcança", async () => {
  const { db, org, id } = await sent("antecipado");
  await setFollowupPaused(db, org, id, true, new Date("2026-12-06T08:00:00Z"));
  const paused = (await loadQuote(db, id, TODAY))!;
  assert.equal(paused.followupPausedAt, "2026-12-06T08:00:00.000Z");
  assert.equal(paused.status, "enviado");
  await setFollowupPaused(db, org, id, false);
  assert.equal((await loadQuote(db, id, TODAY))!.followupPausedAt, null);
  await assert.rejects(() => setFollowupPaused(db, "outra-org", id, true), DomainError);
});

test("apagar um orçamento com toques de retomada gravados não quebra", async () => {
  const { db, org, id } = await sent("antecipado");
  await db.insert(quoteFollowups).values({ id: "f1", organizationId: org, quoteId: id, revision: 1, stage: "lembrete", channel: "email", sentAt: "2026-12-07T10:00:00.000Z" });
  await deleteQuote(db, org, id);
  assert.equal(await loadQuote(db, id, TODAY), null);
  assert.equal((await db.select().from(quoteFollowups)).length, 0);
});
