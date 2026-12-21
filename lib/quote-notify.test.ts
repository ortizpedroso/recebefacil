import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import type { MailTransport } from "./mailer";
import { saveEmailForm } from "./mailer";
import { notifyAdjustment, notifyDecline, quoteMail, sendQuoteMails } from "./quote-notify";
import type { LineInput, PaymentKind } from "./quote";
import { approveQuote, createQuote, declineQuote, requestAdjustment, sendQuote } from "./quotes";
import { registerPayment } from "./ledger";
import { cents } from "./money";
import { charges, clients, organizations, quotes } from "./schema";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import { addClient, addOrganization, testDatabase } from "./test-support";

const TODAY = "2026-12-05";
const ORIGIN = "https://app.exemplo.com.br";
const line = (description: string, unitCents: number, kind: LineInput["kind"] = "mao_de_obra"): LineInput => ({ catalogItemId: null, description, includes: "Cobre <b>e</b> fita", kind, quantity: 1, unitCents, removable: false });

async function approved(kind: PaymentKind, email = "ana@cliente.com") {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-n");
  const client = await addClient(db, org, "Ana Souza");
  await db.update(clients).set({ email }).where(eq(clients.id, client));
  await saveEmailForm(db, { host: "smtp.hostinger.com", port: "465", user: "nao-responda@loja.com.br", password: "senha", fromName: "RecebeFácil" }, "dono");
  const id = await createQuote(db, org, { clientId: client, contactLabel: "", contactPhone: "", quotedOn: TODAY, validUntil: "2026-12-15", serviceStart: "2026-12-20", serviceEnd: "2026-12-20", paymentKind: kind, notIncluded: "", notes: "", lines: [line("Instalação", 100_000), line("Material", 50_000, "material")] });
  await sendQuote(db, { id: org, viewerKey: "test:org-n", timezone: "America/Sao_Paulo" }, id);
  const result = await approveQuote(db, id, { chosenIds: [], name: "Ana Souza", ip: "1.1.1.1", agent: "x", today: TODAY, now: new Date("2026-12-05T12:00:00Z") });
  const sent: { to: string; subject: string; text: string; html?: string }[] = [];
  let failing = false;
  const mail = { transport: (): MailTransport => ({ sendMail: async (message) => { if (failing) throw new Error("smtp fora"); sent.push(message); } }) };
  const run = () => sendQuoteMails(db, { origin: ORIGIN, mail, now: new Date("2026-12-05T12:00:00Z") });
  const pay = async (amount: number, nth = 0) => {
    const rows = (await db.select().from(charges).where(eq(charges.saleId, result.saleId))).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.amountCents - b.amountCents);
    await registerPayment(db, org, { chargeId: rows[nth].id, amountCents: cents(amount), paidOn: TODAY, method: "Pix", note: "" });
  };
  return { db, id, sent, run, pay, fail: (value: boolean) => { failing = value; } };
}

test("antecipado: o aceite sai na hora, com o link para pagar, e pago tudo sai um e-mail só, de confirmação e comprovante", async () => {
  const t = await approved("antecipado");
  assert.deepEqual(await t.run(), { acceptances: 1, confirmations: 0, receipts: 0, failed: 0, skipped: 0 });
  assert.match(t.sent[0].subject, /recebemos o seu aceite, ORC-0001/);
  assert.match(t.sent[0].text, /Ainda não há pagamento\. Falta R\$ 1\.500,00\./);
  assert.match(t.sent[0].text, /Pagar agora: https:\/\/app\.exemplo\.com\.br\//);
  assert.ok(t.sent[0].html?.includes("Pagar agora"));
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 0, receipts: 0, failed: 0, skipped: 0 });
  await t.pay(150_000);
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 1, receipts: 1, failed: 0, skipped: 0 });
  assert.match(t.sent[1].subject, /confirmação de contratação e pagamento, ORC-0001/);
  assert.match(t.sent[1].text, /Pagamento concluído: R\$ 1\.500,00/);
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 0, receipts: 0, failed: 0, skipped: 0 });
  assert.equal(t.sent.length, 2);
});

test("aceite: falha de envio volta para a fila, sem e-mail válido nada é marcado, e aprovação antiga não ganha aceite atrasado", async () => {
  const t = await approved("antecipado");
  t.fail(true);
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 0, receipts: 0, failed: 1, skipped: 0 });
  t.fail(false);
  assert.equal((await t.run()).acceptances, 1);
  assert.equal(t.sent.length, 1);
  const [row] = await t.db.select().from(quotes).where(eq(quotes.id, t.id));
  assert.ok(row.acceptanceSentAt);
  const old = await approved("antecipado");
  await old.db.update(quotes).set({ decidedAt: "2026-11-01T10:00:00.000Z" }).where(eq(quotes.id, old.id));
  assert.deepEqual(await old.run(), { acceptances: 0, confirmations: 0, receipts: 0, failed: 0, skipped: 0 });
  const bare = await approved("antecipado", "sem-email");
  assert.deepEqual(await bare.run(), { acceptances: 0, confirmations: 0, receipts: 0, failed: 0, skipped: 1 });
  const [bareRow] = await bare.db.select().from(quotes).where(eq(quotes.id, bare.id));
  assert.equal(bareRow.acceptanceSentAt, null);
});

test("metade: a entrada gera a confirmação dizendo o que falta, e a quitação gera o comprovante", async () => {
  const t = await approved("metade");
  await t.pay(75_000);
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 1, receipts: 0, failed: 0, skipped: 0 });
  assert.match(t.sent[0].text, /Já pago: R\$ 750,00\. Falta R\$ 750,00\. Combinado para 20\/12\/2026, na entrega do serviço\./);
  await t.pay(75_000, 1);
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 0, receipts: 1, failed: 0, skipped: 0 });
  assert.match(t.sent[1].subject, /pagamento concluído/);
  assert.equal((await t.run()).receipts, 0);
});

test("entrega: a confirmação sai na aprovação, sem pagamento, deixando claro o combinado", async () => {
  const t = await approved("entrega");
  assert.equal((await t.run()).confirmations, 1);
  assert.match(t.sent[0].text, /Ainda não há pagamento\. Falta R\$ 1\.500,00\. Combinado para 20\/12\/2026/);
  await t.pay(150_000);
  assert.equal((await t.run()).receipts, 1);
  assert.equal(t.sent.length, 2);
});

test("envio que falha volta para a fila e sai na próxima rodada, uma vez só", async () => {
  const t = await approved("entrega");
  t.fail(true);
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 0, receipts: 0, failed: 1, skipped: 0 });
  t.fail(false);
  assert.equal((await t.run()).confirmations, 1);
  assert.equal(t.sent.length, 1);
  const [row] = await t.db.select().from(quotes).where(eq(quotes.id, t.id));
  assert.ok(row.confirmationSentAt);
});

test("cliente sem e-mail válido não recebe nada e nada fica marcado como enviado", async () => {
  const t = await approved("entrega", "sem-email");
  assert.deepEqual(await t.run(), { acceptances: 0, confirmations: 0, receipts: 0, failed: 0, skipped: 1 });
  const [row] = await t.db.select().from(quotes).where(eq(quotes.id, t.id));
  assert.equal(row.confirmationSentAt, null);
});

test("o e-mail em HTML lista o que foi contratado, escapa o texto e traz o link do orçamento", () => {
  const mail = quoteMail({ kind: "confirmacao", company: "Frio <Total>", companyEmail: "contato@frio.com.br", companyPhone: "(11) 98888-7777", clientName: "Ana Souza", code: "ORC-0001", lines: [{ description: "Instalação", includes: "Cobre <b>e</b> fita", kind: "mao_de_obra", quantity: 1, unitCents: 100_000 }], totalCents: 100_000, paidCents: 0, laterOn: "2026-12-20", acceptedName: "Ana Souza", acceptedOn: "2026-12-05", proof: "ABC123DEF456", url: `${ORIGIN}/o/qX` });
  assert.ok(mail.html.includes("Cobre &lt;b&gt;e&lt;/b&gt; fita"));
  assert.ok(mail.html.includes("Frio &lt;Total&gt;"));
  assert.ok(!mail.html.includes("<b>e</b>"));
  assert.ok(mail.html.includes(`href="${ORIGIN}/o/qX"`));
  assert.equal(mail.replyTo, "contato@frio.com.br");
  assert.match(mail.text, /Código do aceite: ABC123DEF456/);
});

test("ajuste: o profissional recebe o pedido no e-mail da empresa, e sem e-mail da empresa nada sai", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-aj");
  await saveEmailForm(db, { host: "smtp.hostinger.com", port: "465", user: "nao-responda@loja.com.br", password: "senha", fromName: "RecebeFácil" }, "dono");
  const id = await createQuote(db, org, { clientId: "", contactLabel: "Maria do Instagram", contactPhone: "", quotedOn: TODAY, validUntil: "2026-12-15", serviceStart: "", serviceEnd: "", paymentKind: "antecipado", notIncluded: "", notes: "", lines: [line("Pintura", 100_000)] });
  await sendQuote(db, { id: org, viewerKey: "test:org-aj", timezone: "America/Sao_Paulo" }, id);
  const sent: { to: string; subject: string; text: string }[] = [];
  const mail = { transport: (): MailTransport => ({ sendMail: async (message) => { sent.push(message); } }) };
  assert.equal(await notifyAdjustment(db, id, { origin: ORIGIN, mail }), "skipped");
  await requestAdjustment(db, id, "Tire a tinta e inclua pincel.");
  assert.equal(await notifyAdjustment(db, id, { origin: ORIGIN, mail }), "skipped");
  await db.update(organizations).set({ email: "dono@empresa.com.br" }).where(eq(organizations.id, org));
  assert.equal(await notifyAdjustment(db, id, { origin: ORIGIN, mail }), "sent");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "dono@empresa.com.br");
  assert.match(sent[0].subject, /ORC-0001/);
  assert.match(sent[0].text, /Maria do Instagram pediu um ajuste/);
  assert.match(sent[0].text, /Tire a tinta e inclua pincel\./);
  assert.match(sent[0].text, new RegExp(`${ORIGIN}/orcamentos/${id}`));
});

test("recusa: o profissional recebe o motivo no e-mail da empresa, sem e-mail da empresa ou na demo nada sai", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-dc");
  await saveEmailForm(db, { host: "smtp.hostinger.com", port: "465", user: "nao-responda@loja.com.br", password: "senha", fromName: "RecebeFácil" }, "dono");
  const make = async () => {
    const id = await createQuote(db, org, { clientId: "", contactLabel: "Maria do Instagram", contactPhone: "", quotedOn: TODAY, validUntil: "2026-12-15", serviceStart: "", serviceEnd: "", paymentKind: "antecipado", notIncluded: "", notes: "", lines: [line("Pintura", 100_000)] });
    await sendQuote(db, { id: org, viewerKey: "test:org-dc", timezone: "America/Sao_Paulo" }, id);
    return id;
  };
  const sent: { to: string; subject: string; text: string }[] = [];
  const mail = { transport: (): MailTransport => ({ sendMail: async (message) => { sent.push(message); } }) };
  const id = await make();
  assert.equal(await notifyDecline(db, id, { origin: ORIGIN, mail }), "skipped");
  await declineQuote(db, id, { reason: "preco", note: "Muito caro para mim." });
  assert.equal(await notifyDecline(db, id, { origin: ORIGIN, mail }), "skipped");
  await db.update(organizations).set({ email: "dono@empresa.com.br" }).where(eq(organizations.id, org));
  assert.equal(await notifyDecline(db, id, { origin: ORIGIN, mail }), "sent");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "dono@empresa.com.br");
  assert.equal((sent[0] as { replyTo?: string }).replyTo, undefined);
  assert.match(sent[0].subject, /ORC-0001/);
  assert.match(sent[0].text, /Maria do Instagram recusou o orçamento ORC-0001/);
  assert.match(sent[0].text, /Motivo: Achei caro\./);
  assert.match(sent[0].text, /Muito caro para mim\./);
  const other = await make();
  await declineQuote(db, other, {});
  assert.equal(await notifyDecline(db, other, { origin: ORIGIN, mail }), "sent");
  assert.match(sent[1].text, /Motivo: não informado\./);
  await db.update(organizations).set({ viewerKey: PUBLIC_DEMO_KEY }).where(eq(organizations.id, org));
  assert.equal(await notifyDecline(db, other, { origin: ORIGIN, mail }), "skipped");
  assert.equal(sent.length, 2);
});
