import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { createSale, registerPayment, reverseCharge } from "./ledger";
import { cents } from "./money";
import { refundMoneySplit } from "./refund-mediation";
import {
  listBuyerPurchases,
  listRefundRequests,
  processDueRefundRequests,
  registerReturn,
  requestRefund,
  respondRefund,
  type RefundExecutor,
} from "./refund-queue";
import { assessRisk, assertCanWithdraw, openDispute } from "./risk";
import { charges, clients, financialEntries, organizations, outboxEvents } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

const T0 = new Date("2026-12-22T12:00:00Z"); // terça
const plusHours = (date: Date, hours: number) => new Date(date.getTime() + hours * 3600_000);

function fakeExecutor() {
  const calls: { amountCents: number; requestId: string }[] = [];
  const executor: RefundExecutor = async (input) => {
    calls.push({ amountCents: input.amountCents, requestId: input.requestId });
  };
  return { calls, executor };
}

async function paidSale(options: { format?: string; method?: string; gross?: number; orgId: string }) {
  const db = await testDatabase();
  const org = await addOrganization(db, options.orgId);
  await db
    .update(organizations)
    .set({ createdAt: "2026-01-01T00:00:00.000Z", asaasAccountStatus: "aprovada" })
    .where(eq(organizations.id, org));
  const client = await addClient(db, org, "Ana Compradora");
  await db.update(clients).set({ email: "ana@exemplo.com" }).where(eq(clients.id, client));
  const gross = options.gross ?? 29_700;
  const format = options.format ?? "digital";
  const item = await insertCatalog(db, org, {
    kind: "produto",
    name: "Produto",
    description: "",
    category: "",
    sku: "",
    priceCents: cents(gross),
    format,
  });
  const saleId = await createSale(db, org, {
    clientId: client,
    soldOn: "2026-12-20",
    discountCents: cents(0),
    notes: "",
    mode: "avista",
    entryCents: cents(0),
    installmentCount: 1,
    firstDue: "2026-12-20",
    periodicity: "mensal",
    method: options.method ?? "Pix",
    makeContract: false,
    source: "link",
    items: [{ catalogItemId: item, description: "Produto", kind: "produto", quantity: 1, unitCents: cents(gross) }],
  } as Parameters<typeof createSale>[2]);
  const [charge] = await db.select().from(charges).where(eq(charges.saleId, saleId));
  await registerPayment(db, org, {
    chargeId: charge.id,
    amountCents: cents(gross),
    paidOn: "2026-12-20",
    method: options.method ?? "Pix",
    note: "Pago pelo Asaas",
    idempotencyKey: `asaas:pay_${charge.id}`,
  });
  const [orgRow] = await db.select().from(organizations).where(eq(organizations.id, org));
  return { db, org, orgRow, client, saleId, charge };
}

const ask = (ctx: Awaited<ReturnType<typeof paidSale>>, overrides: Record<string, unknown> = {}) =>
  requestRefund(ctx.db, {
    organizationId: ctx.org,
    chargeId: ctx.charge.id,
    buyerEmail: "ana@exemplo.com",
    reason: "arrependimento",
    receivedAt: new Date("2026-12-20T12:00:00Z"),
    now: T0,
    ...overrides,
  } as Parameters<typeof requestRefund>[1]);

test("conta pura: markup só volta no arrependimento legal, processador é do lojista, parcial proporcional com teto", () => {
  const legal = refundMoneySplit({ grossCents: 29_700, processorFeeCents: 199, platformFeeCents: 100, refundCents: 29_700, returnMarkup: true });
  assert.deepEqual(legal, { refundCents: 29_700, markupReturnedCents: 100, processorCostCents: 199, merchantDebitCents: 29_600 });
  const garantia = refundMoneySplit({ grossCents: 29_700, processorFeeCents: 199, platformFeeCents: 100, refundCents: 29_700, returnMarkup: false });
  assert.equal(garantia.markupReturnedCents, 0);
  assert.equal(garantia.merchantDebitCents, 29_700);
  const parcial = refundMoneySplit({ grossCents: 10_000, processorFeeCents: 199, platformFeeCents: 100, refundCents: 2_500, returnMarkup: true });
  assert.equal(parcial.markupReturnedCents, 25);
  assert.equal(parcial.merchantDebitCents, 2_475);
  const teto = refundMoneySplit({ grossCents: 10_000, processorFeeCents: 199, platformFeeCents: 100, refundCents: 9_000, returnMarkup: true, alreadyRefundedCents: 5_000, alreadyMarkupReturnedCents: 100 });
  assert.equal(teto.refundCents, 5_000);
  assert.equal(teto.markupReturnedCents, 0);
});

test("lojista aprova: reembolsa, debita líquido+processador, markup devolvido, outbox e fila fechada", async () => {
  const ctx = await paidSale({ orgId: "org-med-aprova" });
  const request = await ask(ctx);
  assert.equal(request.status, "aguardando_lojista");
  assert.equal(request.legalRegret, true);
  assert.equal(request.merchantDeadlineAt, "2026-12-23T12:00:00.000Z");
  // Pedido duplicado devolve o mesmo, sem fila dupla.
  assert.equal((await ask(ctx)).id, request.id);
  assert.equal((await listBuyerPurchases(ctx.db, "ana@exemplo.com")).length, 1);

  const { calls, executor } = fakeExecutor();
  const done = await respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", now: plusHours(T0, 2), executor });
  assert.equal(done.status, "reembolsado");
  assert.equal(done.refundedCents, 29_700);
  assert.equal(done.markupReturnedCents, 100);
  assert.equal(done.processorCostCents, 199);
  assert.equal(done.merchantDebitCents, 29_600);
  assert.deepEqual(calls, [{ amountCents: 29_700, requestId: request.id }]);

  const entries = await ctx.db.select().from(financialEntries).where(eq(financialEntries.organizationId, ctx.org));
  const debit = entries.find((row) => row.sourceKey === `mediacao:${request.id}`);
  assert.ok(debit);
  assert.equal(debit.netCents, -29_600);
  assert.equal(debit.grossCents - debit.processorFeeCents - debit.platformFeeCents, debit.netCents);
  const topics = (await ctx.db.select().from(outboxEvents).where(eq(outboxEvents.organizationId, ctx.org))).map((row) => row.topic);
  assert.ok(topics.includes("mediacao.pedido") && topics.includes("mediacao.reembolsado"));
  // Segundo clique não reembolsa de novo.
  await assert.rejects(respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", executor }), /encerrado/);
  assert.equal(calls.length, 1);
});

test("lojista não responde em 24h no arrependimento legal: cron reembolsa e debita; garantia vencida vira mediação", async () => {
  const ctx = await paidSale({ orgId: "org-med-omissao" });
  const request = await ask(ctx);
  const { calls, executor } = fakeExecutor();
  const early = await processDueRefundRequests(ctx.db, { now: plusHours(T0, 23), executor });
  assert.deepEqual(early, { refunded: 0, mediation: 0, blocked: 0, failed: 0 });
  const report = await processDueRefundRequests(ctx.db, { now: plusHours(T0, 24), executor });
  assert.equal(report.refunded, 1);
  assert.equal(calls.length, 1);
  const [done] = await listRefundRequests(ctx.db, ctx.org);
  assert.equal(done.id, request.id);
  assert.equal(done.status, "reembolsado");
  assert.match(done.decisionNote, /não respondeu em 24 horas/);

  const garantia = await paidSale({ orgId: "org-med-garantia" });
  const g = await ask(garantia, { reason: "garantia" });
  assert.equal(g.legalRegret, false);
  // 72h úteis de terça 22/12 12h = sexta 25/12 12h UTC (3 dias úteis).
  assert.equal(g.merchantDeadlineAt, "2026-12-25T12:00:00.000Z");
  const gFake = fakeExecutor();
  const gReport = await processDueRefundRequests(garantia.db, { now: new Date("2026-12-25T12:00:00Z"), executor: gFake.executor });
  assert.equal(gReport.mediation, 1);
  assert.equal(gFake.calls.length, 0);
  const [gDone] = await listRefundRequests(garantia.db, garantia.org);
  assert.equal(gDone.status, "mediacao_com_prova");
  assert.equal(gDone.refundedCents, 0);
});

test("lojista discorda com defesa: no arrependimento legal não trava; na garantia com digital consumido vira mediação com prova", async () => {
  const ctx = await paidSale({ orgId: "org-med-defesa-legal" });
  const request = await ask(ctx, { digitalConsumed: true });
  const { calls, executor } = fakeExecutor();
  const done = await respondRefund(ctx.db, ctx.org, request.id, {
    action: "recusou",
    note: "Cliente já consumiu o curso inteiro.",
    now: plusHours(T0, 1),
    executor,
  });
  assert.equal(done.status, "reembolsado");
  assert.equal(done.digitalConsumed, true);
  assert.match(done.decisionNote, /discordou/);
  assert.equal(calls.length, 1);

  const garantia = await paidSale({ orgId: "org-med-defesa-garantia" });
  const g = await ask(garantia, { reason: "garantia", digitalConsumed: true });
  const gFake = fakeExecutor();
  const mediated = await respondRefund(garantia.db, garantia.org, g.id, {
    action: "recusou",
    note: "Conteúdo consumido e garantia não cobre mau uso.",
    now: plusHours(T0, 1),
    executor: gFake.executor,
  });
  assert.equal(mediated.status, "mediacao_com_prova");
  assert.match(mediated.decisionNote, /consumido/);
  assert.equal(gFake.calls.length, 0);
  // Na mediação, aprovar depois ainda fecha com reembolso (markup fica, fora do arrependimento legal).
  const approved = await respondRefund(garantia.db, garantia.org, g.id, { action: "aprovou", now: plusHours(T0, 30), executor: gFake.executor });
  assert.equal(approved.status, "reembolsado");
  assert.equal(approved.markupReturnedCents, 0);
  assert.equal(approved.merchantDebitCents, 29_700);
});

test("já sacou e ficou sem saldo: débito vira saldo negativo visível e bloqueia saque", async () => {
  const ctx = await paidSale({ orgId: "org-med-sem-saldo" });
  const request = await ask(ctx);
  const { executor } = fakeExecutor();
  await respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", now: T0, executor });
  // Líquido Pix era 29_401 disponível no dia; débito de 29_600 deixa -199 (custo do processador).
  const risk = await assessRisk(ctx.db, ctx.orgRow, "2026-12-22");
  assert.equal(risk.availableNowCents, -199);
  assert.equal(risk.debtCents, 199);
  await assert.rejects(assertCanWithdraw(ctx.db, ctx.orgRow, 1_000, "2026-12-22"), /saldo negativo/);
  const [done] = await listRefundRequests(ctx.db, ctx.org);
  assert.equal(done.merchantDebitCents, 29_600);
});

test("físico não devolvido fica registrado sem desfazer o reembolso; devolvido também", async () => {
  const ctx = await paidSale({ orgId: "org-med-fisico", format: "fisico" });
  const request = await ask(ctx);
  assert.equal(request.returnStatus, "aguardando_devolucao");
  const { executor } = fakeExecutor();
  await respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", now: T0, executor });
  const missing = await registerReturn(ctx.db, ctx.org, request.id, { returned: false, note: "Prazo de postagem venceu sem código.", now: plusHours(T0, 24 * 10) });
  assert.equal(missing.returnStatus, "nao_devolvido");
  assert.equal(missing.status, "reembolsado");
  const returned = await registerReturn(ctx.db, ctx.org, request.id, { returned: true, note: "Chegou depois.", now: plusHours(T0, 24 * 12) });
  assert.equal(returned.returnStatus, "devolvido");
});

test("chargeback paralelo não devolve duas vezes: aberto pausa, perdido encerra sem novo reembolso, webhook depois não debita de novo", async () => {
  // Chargeback aberto antes da execução: pausa, executor nem é chamado.
  const ctx = await paidSale({ orgId: "org-med-cb-aberto", method: "Cartão" });
  const request = await ask(ctx);
  await openDispute(ctx.db, ctx.org, { paymentId: "pay_cb", chargeId: ctx.charge.id, amountCents: 29_700, openedOn: "2026-12-22" });
  const { calls, executor } = fakeExecutor();
  const paused = await respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", now: T0, executor });
  assert.equal(paused.status, "mediacao_com_prova");
  assert.match(paused.decisionNote, /Chargeback em aberto/);
  assert.equal(calls.length, 0);

  // Chargeback já estornado no ledger: pedido novo nem nasce / execução encerra sem pagar.
  const lost = await paidSale({ orgId: "org-med-cb-perdido", method: "Cartão" });
  await reverseCharge(lost.db, lost.org, lost.charge.id);
  await assert.rejects(ask(lost), /já reembolsada/);

  // Reembolso da mediação primeiro; webhook de chargeback depois não debita de novo.
  const first = await paidSale({ orgId: "org-med-cb-depois", method: "Cartão" });
  const r = await ask(first);
  const fake = fakeExecutor();
  const done = await respondRefund(first.db, first.org, r.id, { action: "aprovou", now: T0, executor: fake.executor });
  assert.equal(done.status, "reembolsado");
  const before = await first.db.select().from(financialEntries).where(eq(financialEntries.organizationId, first.org));
  await reverseCharge(first.db, first.org, first.charge.id);
  const after = await first.db.select().from(financialEntries).where(eq(financialEntries.organizationId, first.org));
  assert.equal(after.length, before.length);
  assert.equal(after.filter((row) => row.kind === "estorno").length, 1);
});

test("reembolso parcial: aprova parte, restante pode pedir de novo e o teto fecha no bruto", async () => {
  const ctx = await paidSale({ orgId: "org-med-parcial", gross: 10_000 });
  const request = await ask(ctx, { amountCents: 2_500 });
  const { calls, executor } = fakeExecutor();
  const done = await respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", now: T0, executor });
  assert.equal(done.refundedCents, 2_500);
  assert.equal(done.markupReturnedCents, 25);
  assert.equal(done.merchantDebitCents, 2_475);
  assert.equal(calls[0].amountCents, 2_500);
  const [charge] = await ctx.db.select().from(charges).where(eq(charges.id, ctx.charge.id));
  assert.equal(charge.paidCents, 7_500);

  const rest = await ask(ctx, { now: plusHours(T0, 1) });
  assert.equal(rest.amountCents, 7_500);
  const doneRest = await respondRefund(ctx.db, ctx.org, rest.id, { action: "aprovou", now: plusHours(T0, 2), executor });
  assert.equal(doneRest.refundedCents, 7_500);
  assert.equal(doneRest.markupReturnedCents, 75);
  assert.equal(done.refundedCents + doneRest.refundedCents, 10_000);
  assert.equal(done.markupReturnedCents + doneRest.markupReturnedCents, 100);
  await assert.rejects(ask(ctx, { now: plusHours(T0, 3) }), /já reembolsada/);
});

test("falha do processador não lança débito e o pedido volta para a fila", async () => {
  const ctx = await paidSale({ orgId: "org-med-falha" });
  const request = await ask(ctx);
  const failing: RefundExecutor = async () => {
    throw new Error("Asaas fora do ar");
  };
  await assert.rejects(respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", now: T0, executor: failing }), /Não foi possível reembolsar/);
  const [row] = await listRefundRequests(ctx.db, ctx.org);
  assert.equal(row.status, "aguardando_lojista");
  assert.equal(row.refundedCents, 0);
  const entries = await ctx.db.select().from(financialEntries).where(eq(financialEntries.organizationId, ctx.org));
  assert.equal(entries.filter((entry) => entry.kind === "estorno").length, 0);
  // E a nova tentativa fecha.
  const { executor } = fakeExecutor();
  const done = await respondRefund(ctx.db, ctx.org, request.id, { action: "aprovou", now: plusHours(T0, 1), executor });
  assert.equal(done.status, "reembolsado");
});

test("arrependimento fora dos 7 dias nasce em mediação com prova, sem prazo automático", async () => {
  const ctx = await paidSale({ orgId: "org-med-tarde" });
  const request = await ask(ctx, { now: new Date("2026-12-28T12:00:01Z") });
  assert.equal(request.status, "mediacao_com_prova");
  assert.equal(request.legalRegret, false);
  assert.equal(request.merchantDeadlineAt, null);
  const { calls, executor } = fakeExecutor();
  const report = await processDueRefundRequests(ctx.db, { now: new Date("2027-01-10T12:00:00Z"), executor });
  assert.equal(report.refunded, 0);
  assert.equal(calls.length, 0);
});
