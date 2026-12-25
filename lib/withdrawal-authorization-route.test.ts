// Rota de autorização de saque (app/api/webhooks/asaas/saque/route.ts): o mecanismo de validação do
// Asaas pergunta aqui antes de cada transferência da subconta sair. A rota usa getDb() global, então o
// teste aponta RECEBEFACIL_DATA para uma pasta temporária própria antes da primeira chamada e semeia o
// mesmo banco que a rota vai ler. Token é o mesmo do webhook de cobranças (asaas-access-token).
process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { POST } from "../app/api/webhooks/asaas/saque/route";
import { getDb } from "./db";
import { organizations, withdrawals, type WithdrawalStatus } from "./schema";
import { configurePlatform } from "./test-asaas";
import { addOrganization } from "./test-support";

process.env.RECEBEFACIL_DATA = mkdtempSync(join(tmpdir(), "recebefacil-saque-rota-"));
delete process.env.DATABASE_URL;

const ORG = "org-saque-rota";
let token = "";
let seeded: Promise<void> | undefined;

async function seedWithdrawal(id: string, status: WithdrawalStatus, amountCents: number, asaasTransferId: string | null) {
  const db = await getDb();
  const stamp = "2026-11-17T15:00:00.000Z";
  await db.insert(withdrawals).values({
    id,
    organizationId: ORG,
    amountCents,
    feeCents: 0,
    pixKey: "maria@loja.com",
    pixKeyType: "EMAIL",
    status,
    asaasTransferId,
    createdAt: stamp,
    updatedAt: stamp,
  });
}

// Semeia uma vez: plataforma com token, uma empresa e saques em cada situação que a rota decide.
function seed() {
  seeded ??= (async () => {
    const db = await getDb();
    await addOrganization(db, ORG);
    await seedWithdrawal("saque-aberto", "processando", 5_000, "tra_aberto");
    await seedWithdrawal("saque-pendente", "pendente", 7_550, null);
    await seedWithdrawal("saque-pago", "pago", 5_000, "tra_pago");
    await seedWithdrawal("saque-falhou", "falhou", 5_000, "tra_falhou");
    await seedWithdrawal("saque-cancelado", "cancelado", 5_000, "tra_cancelado");
  })();
  return seeded;
}

async function call(body: unknown, givenToken: string | null) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (givenToken !== null) headers["asaas-access-token"] = givenToken;
  const response = await POST(new Request("http://localhost/api/webhooks/asaas/saque", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  }));
  return { status: response.status, body: (await response.json()) as { status?: string; refuseReason?: string; error?: string } };
}

const transfer = (fields: Record<string, unknown>) => ({ type: "TRANSFER_CREATED", transfer: fields });

test("sem token configurado na plataforma, a rota recusa tudo com 401", async () => {
  await seed();
  const anonymous = await call(transfer({ id: "tra_aberto", value: 50, externalReference: "saque-aberto" }), null);
  assert.deepEqual([anonymous.status, anonymous.body.error], [401, "Token inválido."]);
  const guessed = await call(transfer({ id: "tra_aberto", value: 50, externalReference: "saque-aberto" }), "token-chutado-com-mais-de-32-caracteres");
  assert.equal(guessed.status, 401);
});

test("token ausente ou errado não autoriza nem saque válido", async () => {
  await seed();
  token = await configurePlatform(await getDb());
  const valid = transfer({ id: "tra_aberto", value: 50, externalReference: "saque-aberto" });
  assert.equal((await call(valid, null)).status, 401, "sem o cabeçalho asaas-access-token");
  assert.equal((await call(valid, "")).status, 401, "token vazio");
  assert.equal((await call(valid, `${token}x`)).status, 401, "token quase igual não passa");
  assert.equal((await call(valid, token.toUpperCase())).status, 401, "token é sensível a maiúsculas");
});

test("token certo e saque aberto com o mesmo valor: APPROVED, pela referência e pelo id da transferência", async () => {
  await seed();
  const byReference = await call(transfer({ id: "tra_aberto", value: 50, externalReference: "saque-aberto" }), token);
  assert.deepEqual([byReference.status, byReference.body], [200, { status: "APPROVED" }]);
  // Sem externalReference, o id da transferência já registrado encontra o saque.
  const byTransferId = await call(transfer({ id: "tra_aberto", value: 50 }), token);
  assert.deepEqual(byTransferId.body, { status: "APPROVED" });
  // Saque ainda pendente (transferência nem nasceu no Asaas) também passa com valor exato, centavos incluídos.
  const pending = await call(transfer({ value: 75.5, externalReference: "saque-pendente" }), token);
  assert.deepEqual(pending.body, { status: "APPROVED" });
});

test("valor diferente do pedido é recusado, mesmo por um centavo", async () => {
  await seed();
  for (const value of [49.99, 50.01, 60, 0]) {
    const refused = await call(transfer({ id: "tra_aberto", value, externalReference: "saque-aberto" }), token);
    assert.deepEqual([refused.status, refused.body], [200, { status: "REFUSED", refuseReason: "Valor diferente do saque pedido." }], `value=${value}`);
  }
  const missing = await call(transfer({ id: "tra_aberto", externalReference: "saque-aberto" }), token);
  assert.deepEqual(missing.body, { status: "REFUSED", refuseReason: "Valor diferente do saque pedido." }, "sem value não aprova");
});

test("saque desconhecido e saque já encerrado são recusados com o motivo certo", async () => {
  await seed();
  const unknown = await call(transfer({ id: "tra_desconhecida", value: 50, externalReference: "saque-que-nao-existe" }), token);
  assert.deepEqual(unknown.body, { status: "REFUSED", refuseReason: "Saque desconhecido pela plataforma." });
  const empty = await call(transfer({}), token);
  assert.deepEqual(empty.body, { status: "REFUSED", refuseReason: "Saque desconhecido pela plataforma." });
  for (const [id, transferId] of [["saque-pago", "tra_pago"], ["saque-falhou", "tra_falhou"], ["saque-cancelado", "tra_cancelado"]] as const) {
    const closed = await call(transfer({ id: transferId, value: 50, externalReference: id }), token);
    assert.deepEqual(closed.body, { status: "REFUSED", refuseReason: "Saque já encerrado." }, id);
  }
  // A referência manda: apontar para um saque encerrado não aprova pelo id de um saque aberto.
  const crossed = await call(transfer({ id: "tra_aberto", value: 50, externalReference: "saque-pago" }), token);
  assert.deepEqual(crossed.body, { status: "REFUSED", refuseReason: "Saque já encerrado." });
});

test("corpo inválido com token certo é REFUSED (não 500): o Asaas recebe decisão, não erro", async () => {
  await seed();
  for (const body of ["não é json", "{}", JSON.stringify({ transfer: null }), JSON.stringify({ transfer: { value: "50" } })]) {
    const refused = await call(body, token);
    assert.deepEqual([refused.status, refused.body], [200, { status: "REFUSED", refuseReason: "Corpo inválido." }], body);
  }
  // Mas corpo inválido sem token continua 401: o token é conferido antes do corpo.
  assert.equal((await call("não é json", null)).status, 401);
});

test("a decisão não muda o saque: autorizar não marca pago nem cria registro", async () => {
  await seed();
  const db = await getDb();
  const before = await db.select().from(withdrawals);
  await call(transfer({ id: "tra_aberto", value: 50, externalReference: "saque-aberto" }), token);
  await call(transfer({ id: "tra_aberto", value: 60, externalReference: "saque-aberto" }), token);
  const after = await db.select().from(withdrawals);
  assert.deepEqual(after, before);
  const [org] = await db.select().from(organizations);
  assert.equal(org.id, ORG);
});
