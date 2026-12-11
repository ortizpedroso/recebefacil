process.env.RECEBEFACIL_SECRET = "q".repeat(40);

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { and, eq } from "drizzle-orm";
import { shiftDays } from "./dates";
import type { DB } from "./db";
import { saveEmailForm } from "./mailer";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import type { QuoteStatus } from "./quote";
import {
  currentFollowupStage,
  FOLLOWUP_STAGES,
  followupEmail,
  followupMessage,
  followupState,
  markQuoteFollowupSent,
  nextFollowup,
  quoteFollowupQueue,
  runQuoteFollowups,
  unmarkQuoteFollowupSent,
} from "./quote-followup";
import { clients, organizations, quoteFollowups, quotes, subscriptions } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";

type Sent = { to: string; subject: string; text: string; html?: string; replyTo?: string };

function mailbox(failing = false) {
  const sent: Sent[] = [];
  return { sent, mail: { transport: () => ({ sendMail: async (message: Sent) => (failing ? Promise.reject(new Error("smtp fora")) : sent.push(message)) }) } };
}

const ORIGIN = "https://app.test";
// 22h30 de domingo, 06/12/2026, em São Paulo. Em UTC já é segunda, 07/12.
const SENT_SUNDAY_NIGHT = "2026-12-07T01:30:00.000Z";
const noon = (day: string) => new Date(`${day}T15:00:00Z`);

async function addSubscription(db: DB, org: string, periodEndsOn = "2099-01-01") {
  await db.insert(subscriptions).values({ id: `sub-${org}`, organizationId: org, planCode: "gestao", status: "ativa", trialEndsOn: "2020-01-01", periodEndsOn });
}

async function world(smtp = true) {
  const db = await testDatabase();
  if (smtp) await saveEmailForm(db, { host: "smtp.exemplo.com", port: "465", user: "contato@recebefacil.com", password: "senha", fromName: "RecebeFácil" }, "teste");
  const org = await addOrganization(db, "org-ana");
  await db.update(organizations).set({ tradeName: "Doces da Ana", email: "ana@doces.com" }).where(eq(organizations.id, org));
  await addSubscription(db, org);
  const client = await addClient(db, org, "Carla Mendes");
  await db.update(clients).set({ email: "carla@cliente.com" }).where(eq(clients.id, client));
  return { db, org, client };
}

let sequence = 0;
type QuotePatch = Partial<{ clientId: string | null; contactLabel: string; contactPhone: string; status: QuoteStatus; followupFrom: string | null; followupPausedAt: string | null; adjustmentAt: string | null; validUntil: string; revision: number; totalCents: number }>;

async function addQuote(db: DB, org: string, patch: QuotePatch = {}): Promise<{ id: string; code: string }> {
  const id = randomUUID();
  sequence += 1;
  const code = `ORC-${String(sequence).padStart(4, "0")}`;
  const iso = SENT_SUNDAY_NIGHT;
  await db.insert(quotes).values({
    id,
    organizationId: org,
    code,
    clientId: null,
    status: "enviado",
    quotedOn: "2026-12-06",
    validUntil: "2026-12-16",
    paymentKind: "metade",
    totalCents: 150_000,
    sentAt: iso,
    followupFrom: iso,
    createdAt: iso,
    updatedAt: iso,
    ...patch,
  });
  return { id, code };
}

async function rows(db: DB, quoteId: string) {
  return db.select().from(quoteFollowups).where(eq(quoteFollowups.quoteId, quoteId));
}

const run = (db: DB, now: Date, mail = mailbox().mail) => runQuoteFollowups(db, { now, origin: ORIGIN, mail });

test("etapas puras: D+2, D+5 e D+9 dentro da validade, sem rajada de etapas atrasadas", () => {
  const anchor = "2026-12-06";
  const valid = "2026-12-16";
  const expected: Record<string, string | null> = {
    "2026-12-07": null,
    "2026-12-08": "lembrete",
    "2026-12-10": "lembrete",
    "2026-12-11": "duvida",
    "2026-12-13": "duvida",
    "2026-12-14": null,
    "2026-12-15": "ultimo",
    "2026-12-16": "ultimo",
    "2026-12-17": null,
  };
  for (const [today, stage] of Object.entries(expected)) assert.equal(currentFollowupStage(anchor, valid, today), stage, today);
  assert.equal(FOLLOWUP_STAGES.length, 3);
  // Validade de 4 dias: só o primeiro retorno cabe.
  for (let day = 0; day <= 12; day += 1) {
    const stage = currentFollowupStage(anchor, shiftDays(anchor, 4), shiftDays(anchor, day));
    assert.ok(stage === null || stage === "lembrete");
  }
});

test("próximo retorno e estado da retomada", () => {
  assert.deepEqual(nextFollowup("2026-12-06", "2026-12-16", "2026-12-07", []), { stage: "lembrete", label: "Primeiro retorno", on: "2026-12-08" });
  assert.deepEqual(nextFollowup("2026-12-06", "2026-12-16", "2026-12-09", ["lembrete"]), { stage: "duvida", label: "Segundo retorno", on: "2026-12-11" });
  assert.deepEqual(nextFollowup("2026-12-06", "2026-12-16", "2026-12-09", []), { stage: "lembrete", label: "Primeiro retorno", on: "2026-12-09" }, "em recuperação mostra hoje");
  assert.equal(nextFollowup("2026-12-06", "2026-12-16", "2026-12-16", ["lembrete", "duvida", "ultimo"]), null);
  assert.equal(nextFollowup("2026-12-06", "2026-12-10", "2026-12-09", ["lembrete"]), null, "validade curta corta as etapas seguintes");

  const base = { status: "enviado" as QuoteStatus, followupFrom: SENT_SUNDAY_NIGHT, followupPausedAt: null, adjustmentAt: null, validUntil: "2026-12-16" };
  assert.equal(followupState(base, "2026-12-08"), "ativa");
  assert.equal(followupState({ ...base, followupPausedAt: "x" }, "2026-12-08"), "pausada");
  assert.equal(followupState({ ...base, adjustmentAt: "x" }, "2026-12-08"), "ajuste");
  assert.equal(followupState(base, "2026-12-17"), "vencida");
  assert.equal(followupState({ ...base, status: "aprovado" }, "2026-12-08"), "encerrada");
  assert.equal(followupState({ ...base, followupFrom: null }, "2026-12-08"), "sem_retomada");
});

test("textos: um por etapa, com valor, link e validade; sem e-mail válido da empresa, rodapé sem convite para responder", () => {
  const input = { clientName: "Carla Mendes", company: "Doces da Ana", code: "ORC-0001", totalCents: 150_000, validUntil: "2026-12-16", link: "https://app.test/o/abc" };
  const first = followupMessage({ ...input, stage: "lembrete" });
  assert.match(first, /^Olá, Carla! Aqui é da Doces da Ana\. .*ORC-0001, de R\$\s?1\.500,00\..*https:\/\/app\.test\/o\/abc$/);
  assert.match(followupMessage({ ...input, stage: "duvida" }), /pedir um ajuste direto no link/);
  assert.match(followupMessage({ ...input, stage: "ultimo" }), /vale até 16\/12\/2026.*obrigado pela atenção!$/);
  const last = followupEmail({ ...input, stage: "ultimo", companyEmail: "" });
  assert.equal(last.subject, "Doces da Ana: orçamento ORC-0001 vale até 16/12/2026");
  assert.equal(last.replyTo, undefined);
  assert.ok(last.text.endsWith("--\nMensagem enviada pelo RecebeFácil em nome de Doces da Ana."));
  for (const stage of ["lembrete", "duvida", "ultimo"] as const) assert.doesNotMatch(followupMessage({ ...input, stage }) + followupEmail({ ...input, stage, companyEmail: "a@b.co" }).text, /—/);
});

test("(a)(i) e-mail no fuso da empresa: D+2, D+5 e D+9 contando do domingo em São Paulo, com resposta para a empresa e link do orçamento", async () => {
  const { db, org, client } = await world();
  const quote = await addQuote(db, org, { clientId: client });
  const box = mailbox();
  // 01:30Z de terça ainda é segunda (D+1) em São Paulo: nada sai.
  assert.deepEqual(await run(db, new Date("2026-12-08T01:30:00Z"), box.mail), { emailed: 0, failed: 0 });
  const days: string[] = [];
  for (let day = 7; day <= 17; day += 1) {
    const today = `2026-12-${String(day).padStart(2, "0")}`;
    const before = box.sent.length;
    await run(db, noon(today), box.mail);
    if (box.sent.length > before) days.push(today);
  }
  assert.deepEqual(days, ["2026-12-08", "2026-12-11", "2026-12-15"], "a âncora é o domingo local, não a segunda em UTC");
  assert.deepEqual(box.sent.map((mail) => mail.subject), ["Doces da Ana: conseguiu ver o orçamento " + quote.code + "?", `Doces da Ana: quer ajustar algo no orçamento ${quote.code}?`, `Doces da Ana: orçamento ${quote.code} vale até 16/12/2026`]);
  for (const mail of box.sent) {
    assert.equal(mail.to, "carla@cliente.com");
    assert.equal(mail.replyTo, "ana@doces.com");
    assert.match(mail.text, /https:\/\/app\.test\/o\/[A-Za-z0-9_-]+/);
    assert.match(mail.text, /--\nMensagem enviada pelo RecebeFácil em nome de Doces da Ana\. Para falar com a empresa ou deixar de receber estes avisos, responda este e-mail\.$/);
  }
  assert.deepEqual((await rows(db, quote.id)).map((row) => [row.stage, row.channel, row.revision]).sort(), [["duvida", "email", 1], ["lembrete", "email", 1], ["ultimo", "email", 1]]);
});

test("(b)(c) rodar duas vezes no mesmo dia envia um e-mail; SMTP fora libera a reserva e a rodada seguinte envia", async () => {
  const { db, org, client } = await world();
  const quote = await addQuote(db, org, { clientId: client });
  assert.deepEqual(await run(db, noon("2026-12-08"), mailbox(true).mail), { emailed: 0, failed: 1 });
  assert.equal((await rows(db, quote.id)).length, 0, "a reserva foi liberada");
  const box = mailbox();
  assert.deepEqual(await run(db, noon("2026-12-08"), box.mail), { emailed: 1, failed: 0 });
  assert.deepEqual(await run(db, noon("2026-12-08"), box.mail), { emailed: 0, failed: 0 });
  assert.deepEqual(await run(db, noon("2026-12-09"), box.mail), { emailed: 0, failed: 0 }, "a janela de recuperação não repete a etapa já enviada");
  assert.equal(box.sent.length, 1);
});

test("(j) duas rotinas ao mesmo tempo geram um envio só", async () => {
  const { db, org, client } = await world();
  const quote = await addQuote(db, org, { clientId: client });
  const box = mailbox();
  const reports = await Promise.all([run(db, noon("2026-12-08"), box.mail), run(db, noon("2026-12-08"), box.mail), run(db, noon("2026-12-08"), box.mail)]);
  assert.equal(box.sent.length, 1);
  assert.equal(reports.reduce((total, report) => total + report.emailed, 0), 1);
  assert.equal((await rows(db, quote.id)).length, 1);
});

test("(d) não envia com ajuste, pausa, validade vencida, decisão, opt-out, sem âncora, plano bloqueado, demo, nem no domingo", async () => {
  const { db, org, client } = await world();
  const optOut = await addClient(db, org, "Bruno Sem Aviso");
  await db.update(clients).set({ email: "bruno@cliente.com", optOutReminders: true }).where(eq(clients.id, optOut));
  for (const patch of [
    { adjustmentAt: "2026-12-07T12:00:00.000Z" },
    { followupPausedAt: "2026-12-07T12:00:00.000Z" },
    { validUntil: "2026-12-07" },
    { status: "aprovado" as const },
    { status: "recusado" as const },
    { status: "cancelado" as const },
    { status: "rascunho" as const },
    { followupFrom: null },
    { clientId: optOut },
  ]) {
    await addQuote(db, org, { clientId: client, ...patch });
  }
  const box = mailbox();
  assert.deepEqual(await run(db, noon("2026-12-08"), box.mail), { emailed: 0, failed: 0 });
  assert.deepEqual(await quoteFollowupQueue(db, (await db.select().from(organizations).where(eq(organizations.id, org)))[0], "2026-12-08", ORIGIN), []);

  const blocked = await addOrganization(db, "org-bloqueada");
  await addSubscription(db, blocked, "2026-11-30");
  const blockedClient = await addClient(db, blocked, "Dora");
  await db.update(clients).set({ email: "dora@cliente.com" }).where(eq(clients.id, blockedClient));
  await addQuote(db, blocked, { clientId: blockedClient });

  const demo = await addOrganization(db, "org-demo");
  await db.update(organizations).set({ viewerKey: PUBLIC_DEMO_KEY }).where(eq(organizations.id, demo));
  const demoClient = await addClient(db, demo, "Eva");
  await db.update(clients).set({ email: "eva@cliente.com" }).where(eq(clients.id, demoClient));
  await addQuote(db, demo, { clientId: demoClient });

  const badZone = await addOrganization(db, "org-fuso-ruim");
  await db.update(organizations).set({ timezone: "Lugar/Nenhum" }).where(eq(organizations.id, badZone));
  assert.deepEqual(await run(db, noon("2026-12-08"), box.mail), { emailed: 0, failed: 0 }, "fuso inválido é pulado sem derrubar as demais");
  assert.equal(box.sent.length, 0);

  // Etapa que cai no domingo sai na segunda.
  const { db: db2, org: org2, client: client2 } = await world();
  await addQuote(db2, org2, { clientId: client2, followupFrom: "2026-12-11T13:00:00.000Z", validUntil: "2026-12-21" });
  const sunday = mailbox();
  assert.deepEqual(await run(db2, noon("2026-12-13"), sunday.mail), { emailed: 0, failed: 0 });
  assert.deepEqual(await run(db2, noon("2026-12-14"), sunday.mail), { emailed: 1, failed: 0 });
  assert.match(sunday.sent[0].subject, /conseguiu ver o orçamento/);
});

test("sem SMTP configurado a rotina não faz nada e não grava reserva", async () => {
  const { db, org, client } = await world(false);
  const quote = await addQuote(db, org, { clientId: client });
  assert.deepEqual(await run(db, noon("2026-12-08")), { emailed: 0, failed: 0 });
  assert.equal((await rows(db, quote.id)).length, 0);
});

test("(e) o reenvio de uma versão nova recomeça a sequência", async () => {
  const { db, org, client } = await world();
  const quote = await addQuote(db, org, { clientId: client });
  const box = mailbox();
  await run(db, noon("2026-12-08"), box.mail);
  assert.equal(box.sent.length, 1);
  // O cliente pediu ajuste: para.
  await db.update(quotes).set({ adjustmentAt: "2026-12-09T12:00:00.000Z" }).where(eq(quotes.id, quote.id));
  await run(db, noon("2026-12-11"), box.mail);
  assert.equal(box.sent.length, 1);
  // Reenviado na quinta, 10/12: versão 2, nova âncora, validade nova.
  await db.update(quotes).set({ adjustmentAt: null, revision: 2, followupFrom: "2026-12-10T13:00:00.000Z", validUntil: "2026-12-20" }).where(eq(quotes.id, quote.id));
  assert.deepEqual(await run(db, noon("2026-12-11"), box.mail), { emailed: 0, failed: 0 });
  assert.deepEqual(await run(db, noon("2026-12-12"), box.mail), { emailed: 1, failed: 0 });
  assert.match(box.sent[1].subject, /conseguiu ver o orçamento/);
  assert.deepEqual((await rows(db, quote.id)).map((row) => `${row.revision}:${row.stage}`).sort(), ["1:lembrete", "2:lembrete"]);
});

test("(f) etapa perdida por mais de 2 dias não dispara; a seguinte sai no dia dela", async () => {
  const { db, org, client } = await world();
  const quote = await addQuote(db, org, { clientId: client });
  const box = mailbox();
  // Rotina parada de 07/12 a 10/12: o primeiro retorno (08/12, janela até 10/12) se perde.
  assert.deepEqual(await run(db, noon("2026-12-11"), box.mail), { emailed: 1, failed: 0 });
  assert.match(box.sent[0].subject, /quer ajustar algo/);
  assert.deepEqual(await run(db, noon("2026-12-14"), box.mail), { emailed: 0, failed: 0 }, "entre etapas nada sai");
  assert.deepEqual((await rows(db, quote.id)).map((row) => row.stage), ["duvida"]);
});

test("(h) validade de 4 dias gera só o primeiro retorno", async () => {
  const { db, org, client } = await world();
  const quote = await addQuote(db, org, { clientId: client, validUntil: "2026-12-10" });
  const box = mailbox();
  for (let day = 7; day <= 16; day += 1) await run(db, noon(`2026-12-${String(day).padStart(2, "0")}`), box.mail);
  assert.equal(box.sent.length, 1);
  assert.deepEqual((await rows(db, quote.id)).map((row) => row.stage), ["lembrete"]);
});

test("(g) fila do WhatsApp: maior valor primeiro, esconde a etapa marcada, Desfazer devolve, e-mail enviado não esconde", async () => {
  const { db, org, client } = await world();
  const small = await addQuote(db, org, { clientId: client, totalCents: 50_000 });
  const loose = await addQuote(db, org, { contactLabel: "Rui da obra", contactPhone: "(21) 99999-0000", totalCents: 300_000 });
  await addQuote(db, org, { contactLabel: "Sem telefone", contactPhone: "", totalCents: 900_000 });
  const [orgRow] = await db.select().from(organizations).where(eq(organizations.id, org));

  await run(db, noon("2026-12-08"));
  const queue = await quoteFollowupQueue(db, orgRow, "2026-12-08", ORIGIN);
  assert.deepEqual(queue.map((item) => [item.code, item.clientName, item.whatsapp, item.stage, item.label]), [
    [loose.code, "Rui da obra", "(21) 99999-0000", "lembrete", "Primeiro retorno"],
    [small.code, "Carla Mendes", "(11) 98877-1020", "lembrete", "Primeiro retorno"],
  ]);
  assert.match(queue[0].message, /^Olá, Rui! Aqui é da Doces da Ana\..*https:\/\/app\.test\/o\//);

  await markQuoteFollowupSent(db, org, small.id, "lembrete", noon("2026-12-08"));
  await markQuoteFollowupSent(db, org, small.id, "lembrete", noon("2026-12-08"));
  assert.equal((await db.select().from(quoteFollowups).where(and(eq(quoteFollowups.quoteId, small.id), eq(quoteFollowups.channel, "whatsapp")))).length, 1, "marcar duas vezes grava uma");
  assert.deepEqual((await quoteFollowupQueue(db, orgRow, "2026-12-08", ORIGIN)).map((item) => item.code), [loose.code]);
  assert.deepEqual((await quoteFollowupQueue(db, orgRow, "2026-12-11", ORIGIN)).map((item) => [item.code, item.stage]), [[loose.code, "duvida"], [small.code, "duvida"]], "a etapa seguinte volta à fila");

  await unmarkQuoteFollowupSent(db, org, small.id, "lembrete");
  assert.deepEqual((await quoteFollowupQueue(db, orgRow, "2026-12-08", ORIGIN)).map((item) => item.code), [loose.code, small.code]);
  assert.deepEqual((await rows(db, small.id)).map((row) => row.channel), ["email"], "Desfazer não apaga o e-mail que saiu");

  // Outra empresa não marca nem desmarca o orçamento alheio.
  await addOrganization(db, "org-outra");
  await markQuoteFollowupSent(db, "org-outra", small.id, "lembrete", noon("2026-12-08"));
  assert.equal((await rows(db, small.id)).length, 1);
});
