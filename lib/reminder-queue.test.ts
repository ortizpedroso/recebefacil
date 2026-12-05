import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { createCharge } from "./ledger";
import { cents } from "./money";
import { currentStage, listReminders, markReminderSent, reminderQueue, unmarkReminderSent } from "./reminder";
import { clients, organizations, reminderLog } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";

test("a etapa em vigor segue o vencimento: 3 dias antes, no dia, 2, 7 e 15 dias depois, e some depois de 22", () => {
  const due = "2026-12-10";
  const expected: [string, string | null][] = [
    ["2026-12-06", null],
    ["2026-12-07", "antes"],
    ["2026-12-10", "no_dia"],
    ["2026-12-11", "no_dia"],
    ["2026-12-12", "depois"],
    ["2026-12-17", "atraso_7"],
    ["2026-12-25", "atraso_15"],
    ["2027-01-01", null],
  ];
  for (const [today, stage] of expected) assert.equal(currentStage(due, today), stage, today);
});

async function setup() {
  const db = await testDatabase();
  const orgId = await addOrganization(db, "org-fila");
  await db.update(organizations).set({ tradeName: "Pipoca da Joana", lateFineBp: 200, lateInterestMonthlyBp: 100 }).where(eq(organizations.id, orgId));
  const maria = await addClient(db, orgId, "Maria Souza");
  await db.update(clients).set({ whatsapp: "(92) 98888-1001" }).where(eq(clients.id, maria));
  const semZap = await addClient(db, orgId, "Pedro Sem Zap");
  await db.update(clients).set({ whatsapp: "" }).where(eq(clients.id, semZap));
  await createCharge(db, orgId, { clientId: maria, amountCents: cents(10_000), dueOn: "2026-12-10", method: "Pix" });
  await createCharge(db, orgId, { clientId: semZap, amountCents: cents(5_000), dueOn: "2026-12-10", method: "Pix" });
  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId));
  return { db, org };
}

test("a fila mostra só quem tem WhatsApp, com o total e o link, e some depois de marcar enviado", async () => {
  const { db, org } = await setup();
  const [item, ...rest] = await reminderQueue(db, org, "2026-12-17", "https://app.test");
  assert.equal(rest.length, 0, "cliente sem WhatsApp não entra");
  assert.equal(item.clientName, "Maria Souza");
  assert.equal(item.stage, "atraso_7");
  assert.match(item.message, /^Olá, Maria! Aqui é da Pipoca da Joana\./);
  assert.match(item.message, /https:\/\/app\.test\/p\/[A-Za-z0-9_-]{31}/);
  assert.match(item.message, /combina algo que caiba/);

  await markReminderSent(db, org.id, item.chargeId, item.stage, new Date("2026-12-17T15:00:00Z"));
  await markReminderSent(db, org.id, item.chargeId, item.stage, new Date("2026-12-17T15:05:00Z"));
  assert.deepEqual(await reminderQueue(db, org, "2026-12-17", "https://app.test"), []);
  assert.deepEqual((await listReminders(db, org.id)).map((row) => [row.stage, row.status]), [["atraso_7", "enviado"]], "marcar duas vezes não duplica");
  assert.equal((await reminderQueue(db, org, "2026-12-25", "https://app.test"))[0]?.stage, "atraso_15", "a etapa seguinte volta à fila");
});

test("marcar enviado não mexe em cobrança de outra empresa", async () => {
  const { db, org } = await setup();
  const [item] = await reminderQueue(db, org, "2026-12-10", "https://app.test");
  await markReminderSent(db, "outra-empresa", item.chargeId, item.stage, new Date());
  assert.equal((await reminderQueue(db, org, "2026-12-10", "https://app.test")).length, 1);
});

test("desfazer devolve o lembrete marcado à fila, sem apagar um envio feito pela API", async () => {
  const { db, org } = await setup();
  const [item] = await reminderQueue(db, org, "2026-12-10", "https://app.test");
  await markReminderSent(db, org.id, item.chargeId, item.stage, new Date());
  assert.equal((await reminderQueue(db, org, "2026-12-10", "https://app.test")).length, 0);
  await unmarkReminderSent(db, org.id, item.chargeId, item.stage);
  assert.equal((await reminderQueue(db, org, "2026-12-10", "https://app.test"))[0]?.chargeId, item.chargeId);

  await db.insert(reminderLog).values({ id: "api-1", organizationId: org.id, chargeId: item.chargeId, stage: item.stage, status: "enviado", messageId: "wamid.X", createdAt: "x", updatedAt: "x" });
  await unmarkReminderSent(db, org.id, item.chargeId, item.stage);
  assert.equal((await reminderQueue(db, org, "2026-12-10", "https://app.test")).length, 0, "o envio da API continua registrado");
});
