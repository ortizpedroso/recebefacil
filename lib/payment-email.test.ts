import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { createCharge, registerPayment, reverseCharge } from "./ledger";
import type { MailTransport } from "./mailer";
import { cents } from "./money";
import { enqueueOutbox } from "./outbox";
import {
  PAYMENT_BUYER_EMAIL_TOPIC,
  PAYMENT_MERCHANT_EMAIL_TOPIC,
  buyerPaymentEmail,
  merchantPaymentEmail,
  processPaymentEmails,
} from "./payment-email";
import { clients, organizations, outboxEvents } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";

// Fundação de confiança (spec v2): pagamento confirmado gera confirmação por
// e-mail próprio para comprador e lojista, com retry por destinatário.

async function paidCharge(db: Awaited<ReturnType<typeof testDatabase>>, orgId: string) {
  const org = await addOrganization(db, orgId);
  await db.update(organizations).set({ tradeName: "Pinturas do Ortiz", email: "contato@pinturas.com", phone: "(95) 99999-0000" }).where(eq(organizations.id, org));
  const client = await addClient(db, org, "Maria Souza");
  await db.update(clients).set({ email: "maria@cliente.com" }).where(eq(clients.id, client));
  const chargeId = await createCharge(db, org, { clientId: client, amountCents: cents(29_700), dueOn: "2026-12-20", method: "Cartão" });
  const paymentId = await registerPayment(db, org, {
    chargeId,
    amountCents: cents(29_700),
    paidOn: "2026-12-20",
    method: "Cartão",
    note: "",
    idempotencyKey: "asaas:pay-email-1",
  });
  return { org, client, chargeId, paymentId };
}

test("templates: comprador sem taxas do lojista; lojista com líquido e data", () => {
  const data = {
    company: "Pinturas do Ortiz",
    companyEmail: "contato@pinturas.com",
    companyPhone: "",
    clientName: "Maria Souza",
    chargeCode: "COB-0001",
    amountCents: 29_700,
    feeCents: 0,
    method: "Cartão",
    paidOn: "2026-12-20",
    remainingCents: 0,
    processorFeeCents: 937,
    platformFeeCents: 347,
    netCents: 28_416,
    availableOn: "2027-01-21",
  };
  const buyer = buyerPaymentEmail(data);
  assert.match(buyer.subject, /pagamento confirmado/);
  assert.match(buyer.text, /R\$ 297,00/);
  assert.doesNotMatch(buyer.text, /Taxa da plataforma/);
  assert.equal(buyer.replyTo, "contato@pinturas.com");

  const merchant = merchantPaymentEmail(data);
  assert.match(merchant.text, /Taxa de processamento: R\$ 9,37/);
  assert.match(merchant.text, /Taxa da plataforma: R\$ 3,47/);
  assert.match(merchant.text, /Líquido: R\$ 284,16, disponível em 21\/01\/2027/);
});

test("consumidor envia aos dois, conclui eventos e não reenvia em nova rodada", async () => {
  const db = await testDatabase();
  const { org } = await paidCharge(db, "org-email-pagamento");
  const sent: { to: string; subject: string; text: string }[] = [];
  const mail = {
    env: {
      SMTP_HOST: "smtp.hostinger.com",
      SMTP_PORT: "465",
      SMTP_USER: "nao-responda@recebefacil.com.br",
      SMTP_PASSWORD: "segredo-do-ambiente",
      SMTP_FROM_NAME: "RecebeFácil",
    },
    transport: (): MailTransport => ({ sendMail: async (message) => void sent.push(message) }),
  };

  const report = await processPaymentEmails(db, { mail });
  assert.equal(report.done, 3, "evento do pagamento + dois destinatários");
  assert.deepEqual(sent.map((message) => message.to).sort(), ["contato@pinturas.com", "maria@cliente.com"]);
  assert.ok(sent.every((message) => !message.text.includes("segredo-do-ambiente")));
  const rows = await db.select().from(outboxEvents).where(eq(outboxEvents.organizationId, org));
  assert.deepEqual(rows.map((row) => row.topic).sort(), ["email.pagamento.comprador", "email.pagamento.lojista", "pagamento.recebido"]);
  assert.ok(rows.every((row) => row.status === "concluido"));

  assert.equal((await processPaymentEmails(db, { mail })).claimed, 0);
  assert.equal(sent.length, 2, "nova rodada não duplica confirmação");
});

test("falha para um destinatário tenta só ele de novo, sem duplicar o outro", async () => {
  const db = await testDatabase();
  await paidCharge(db, "org-email-retry");
  const sent: string[] = [];
  let merchantFails = true;
  const mail = {
    env: {
      SMTP_HOST: "smtp.hostinger.com",
      SMTP_PORT: "587",
      SMTP_USER: "nao-responda@recebefacil.com.br",
      SMTP_PASSWORD: "segredo-do-ambiente",
    },
    transport: (): MailTransport => ({
      sendMail: async (message) => {
        if (merchantFails && message.to === "contato@pinturas.com") throw new Error("SMTP fora do ar");
        sent.push(message.to);
      },
    }),
  };
  // Tempo relativo ao relógio real: o evento do pagamento nasce com availableAt
  // de agora, então um horário fixo no passado deixaria de ser vencido.
  const now = new Date(Date.now() + 60_000);
  const first = await processPaymentEmails(db, { mail, now });
  assert.equal(first.retried, 1);
  assert.deepEqual(sent, ["maria@cliente.com"]);

  merchantFails = false;
  const second = await processPaymentEmails(db, { mail, now: new Date(now.getTime() + 60_000) });
  assert.equal(second.done, 1);
  assert.deepEqual(sent, ["maria@cliente.com", "contato@pinturas.com"]);
});

test("pagamento estornado antes do envio não gera confirmação", async () => {
  const db = await testDatabase();
  const { org, chargeId } = await paidCharge(db, "org-email-estorno");
  await reverseCharge(db, org, chargeId);
  const sent: string[] = [];
  const report = await processPaymentEmails(db, {
    mail: {
      env: {
        SMTP_HOST: "smtp.hostinger.com",
        SMTP_PORT: "465",
        SMTP_USER: "nao-responda@recebefacil.com.br",
        SMTP_PASSWORD: "segredo-do-ambiente",
      },
      transport: (): MailTransport => ({ sendMail: async (message) => void sent.push(message.to) }),
    },
  });
  assert.equal(report.done, 1, "só o evento original conclui, sem filhos");
  assert.deepEqual(sent, []);
  const rows = await db.select().from(outboxEvents).where(eq(outboxEvents.organizationId, org));
  assert.equal(rows.some((row) => row.topic === PAYMENT_BUYER_EMAIL_TOPIC || row.topic === PAYMENT_MERCHANT_EMAIL_TOPIC), false);
});

test("consumidor não processa tópico de outra frente", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-email-outro-topico");
  await enqueueOutbox(db, { organizationId: org, topic: "outra.frente", dedupeKey: "k", payload: {} });
  const report = await processPaymentEmails(db, { mail: { env: {} } });
  assert.equal(report.claimed, 0);
  const [row] = await db.select().from(outboxEvents);
  assert.equal(row.status, "pendente");
  assert.equal(row.attempts, 0);
});
