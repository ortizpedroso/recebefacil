// Testes de aceite da FASE 3 (nota fiscal pendente + privacidade): REQ-013, REQ-014, REQ-015 e REQ-016 de SPEC.md.
//
// Regra da casa: o valor esperado sai do `criterio` (e das `regras`/`erros`) do REQ, nunca de uma execução do código.
// Quem implementa não edita, apaga nem afrouxa este arquivo.
//
// CONTRATO ASSUMIDO (a spec não nomeia estas funções; os nomes ficam todos aqui para ajustar em um lugar só):
//
//   Banco (lib/schema.ts + lib/sql.ts)                                                                     (REQ-013)
//     fiscal_documents: number, series, access_key e issued_at ficam NULLÁVEIS; nova coluna client_document (text).
//     O índice único fiscal_documents_org_series_number é recriado (drop + create) e vale só onde number IS NOT NULL.
//     Vale também para um banco antigo (NOT NULL e índice cheio): migrate() converte e é idempotente.
//   lib/ledger.ts     applyPayment (via registerPayment / createSale com paidNow): quando a venda quita, cria UMA nota
//                     pendente por venda dentro de um savepoint (falha da nota não desfaz o pagamento).        (REQ-014)
//                     Nota pendente = { status: "pendente", number/series/access_key/issued_at nulos,
//                     client_document = documento do cliente, total_cents = total da venda }.
//   lib/fiscal.ts     createPendingFiscalDocument(tx, organizationId, saleId): chamada por applyPayment; não é testada direto.
//   lib/fiscal.ts     issueFiscalDocument(db, organizationId, saleId, { role, now? }): Promise<{ ok: true; documentId: string } | { ok: false; error: string }>
//                     Emissão manual: converte a nota PENDENTE da venda em EMITIDA (mesmo id, sem criar segunda nota),
//                     com number, series, accessKey (44 caracteres) e issuedAt. Só role com fiscal.emitir; quem não tem, ou
//                     venda que já tem nota emitida, recebe { ok: false } ou DomainError (os dois contam como recusa).
//                     issueFiscalAction em app/actions.ts vira invólucro fino: allow("fiscal.emitir") + esta função.   (REQ-014, REQ-015)
//   lib/fiscal.ts     loadFiscalScreen(db, organizationId, role): Promise<{ documents: FiscalRow[]; canAct: boolean }>
//                     FiscalRow = { id; saleId; status; number: number | null; series: string | null; accessKey: string | null;
//                                   issuedAt: string | null; totalCents: number; clientDocument: string | null }
//                     canAct = true só para quem tem fiscal.emitir (administrador e financeiro). A página app/(painel)/fiscal/page.tsx
//                     lê esta função com session.role e só mostra Emitir/Cancelar quando canAct.                 (REQ-015)
//   lib/lead.ts       eraseLead(db, organizationId, leadId): Promise<void>   apaga o lead; lead de outra empresa ou inexistente
//                                                                           rejeita com DomainError e nada é apagado.   (REQ-016)
//   lib/privacy.ts    eraseClient (já existe): além de anonimizar o cliente, (a) anonimiza client_document das notas do cliente
//                     SEM apagar a nota (retenção legal: status, total, number, series, chave e venda ficam) e
//                     (b) liga clients.opt_out_reminders. A permissão clientes.dados é conferida na ação (eraseClientAction).
//
// Fora do contrato (a spec não diz, então não é testado): a renderização HTML de app/(painel)/fiscal/page.tsx (depende de
// requireSession/cookies do Next), o formato exato da máscara do documento anonimizado, e nota para cliente sem documento.
//
// Onde a feature ainda não existe, o teste falha com "FEATURE AUSENTE" (módulo, função, coluna ou comportamento que falta).
process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { can, type Role } from "./access";
import { migrate, type DB } from "./db";
import { onlyDigits } from "./documents";
import { DomainError } from "./errors";
import { createSale, registerPayment, reverseCharge } from "./ledger";
import { cents } from "./money";
import { eraseClient } from "./privacy";
import { saveWhatsAppSettings } from "./platform-settings";
import { runReminders } from "./reminder";
import { charges, clients, leads, payments, sales, subscriptions } from "./schema";
import * as schema from "./schema";
import { addClient, addOrganization, saleInput, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

process.env.RECEBEFACIL_DATA = mkdtempSync(join(tmpdir(), "recebefacil-fiscal-"));

const CPF = "390.533.447-05"; // CPF válido
const CPF_DIGITOS = "39053344705";
const PAID_ON = "2026-10-20";

// ---------- contrato das funções que ainda não existem ----------
type FiscalRow = {
  id: string;
  saleId: string;
  status: string;
  number: number | null;
  series: string | null;
  accessKey: string | null;
  issuedAt: string | null;
  totalCents: number;
  clientDocument: string | null;
};
type IssueResult = { ok: true; documentId: string } | { ok: false; error: string };
type IssueFiscalDocument = (db: DB, organizationId: string, saleId: string, ctx: { role: Role; now?: Date }) => Promise<IssueResult>;
type LoadFiscalScreen = (db: DB, organizationId: string, role: Role) => Promise<{ documents: FiscalRow[]; canAct: boolean }>;
type EraseLead = (db: DB, organizationId: string, leadId: string) => Promise<void>;

async function seam<T>(module: string, name: string): Promise<T> {
  let loaded: Record<string, unknown>;
  try {
    loaded = (await import(module)) as Record<string, unknown>;
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    if ((code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") && String(message).replaceAll("\\", "/").includes(module.slice(2))) {
      assert.fail(`FEATURE AUSENTE: o módulo lib/${module.slice(2)}.ts não existe.`);
    }
    throw error;
  }
  assert.equal(typeof loaded[name], "function", `FEATURE AUSENTE: lib/${module.slice(2)}.ts não exporta ${name}().`);
  return loaded[name] as T;
}

// ---------- apoio ----------
type Row = Record<string, unknown>;
async function rows<T = Row>(db: DB, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)).rows as T[];
}

const fiscalRows = (db: DB, organizationId: string) => rows(db, sql`select * from fiscal_documents where organization_id = ${organizationId} order by id`);
const fiscalOf = (db: DB, organizationId: string, saleId: string) => rows(db, sql`select * from fiscal_documents where organization_id = ${organizationId} and sale_id = ${saleId}`);

// Pré-condição de REQ-013 que os demais REQs precisam para montar o cenário: sem ela o erro seria um NOT NULL cru do banco.
async function requirePendingSchema(db: DB) {
  const found = await rows<{ column_name: string; is_nullable: string }>(
    db,
    sql`select column_name, is_nullable from information_schema.columns where table_schema = current_schema() and table_name = 'fiscal_documents'`,
  );
  const byName = new Map(found.map((column) => [column.column_name, column.is_nullable]));
  assert.ok(byName.has("client_document"), "FEATURE AUSENTE (REQ-013): fiscal_documents não tem a coluna client_document.");
  for (const column of ["number", "series", "access_key", "issued_at"]) {
    assert.equal(byName.get(column), "YES", `FEATURE AUSENTE (REQ-013): fiscal_documents.${column} ainda é NOT NULL, então não cabe nota pendente.`);
  }
}

async function insertFiscal(
  db: DB,
  organizationId: string,
  saleId: string,
  doc: { status: "pendente" | "emitida"; totalCents: number; number?: number; series?: string; accessKey?: string; issuedAt?: string; clientDocument?: string },
) {
  const id = randomUUID();
  await db.execute(sql`insert into fiscal_documents (id, organization_id, sale_id, number, series, status, total_cents, access_key, issued_at, client_document)
    values (${id}, ${organizationId}, ${saleId}, ${doc.number ?? null}, ${doc.series ?? null}, ${doc.status}, ${doc.totalCents}, ${doc.accessKey ?? null}, ${doc.issuedAt ?? null}, ${doc.clientDocument ?? null})`);
  return id;
}

async function clientWith(db: DB, organizationId: string, name: string, overrides: Partial<{ document: string; whatsapp: string }> = {}) {
  const clientId = await addClient(db, organizationId, name);
  await db.update(clients).set({ document: overrides.document ?? CPF, ...(overrides.whatsapp ? { whatsapp: overrides.whatsapp } : {}) }).where(eq(clients.id, clientId));
  return clientId;
}

// Venda parcelada em 2 de R$ 200,00 (total R$ 400,00), ainda sem pagamento.
async function installmentSale(db: DB, organizationId: string, clientId: string) {
  const saleId = await createSale(db, organizationId, saleInput(clientId, { installmentCount: 2 }));
  const list = await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId)));
  list.sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  assert.equal(list.length, 2, "pré-condição: duas parcelas");
  assert.deepEqual(list.map((charge) => charge.amountCents), [20_000, 20_000], "pré-condição: R$ 200,00 cada");
  return { saleId, first: list[0].id, second: list[1].id };
}

const pay = (db: DB, organizationId: string, chargeId: string, extra: { idempotencyKey?: string } = {}) =>
  registerPayment(db, organizationId, { chargeId, amountCents: cents(20_000), feeCents: cents(0), paidOn: PAID_ON, method: "Pix", note: "", ...extra });

const saleStatus = async (db: DB, saleId: string) => (await db.select().from(sales).where(eq(sales.id, saleId)))[0].status;

// Venda quitada com nota pendente, montada pelo caminho real (applyPayment).
async function paidSale(db: DB, organizationId: string, clientId: string) {
  const sale = await installmentSale(db, organizationId, clientId);
  await pay(db, organizationId, sale.first);
  await pay(db, organizationId, sale.second);
  return sale;
}

// Aceita as duas formas de recusa do contrato: { ok: false } ou DomainError.
async function accepted(attempt: () => Promise<IssueResult>): Promise<boolean> {
  try {
    return (await attempt()).ok;
  } catch (error) {
    if (error instanceof DomainError) return false;
    throw error;
  }
}

// ============================================================================
// REQ-013
// ============================================================================
test("REQ-013: a migração torna number, series, accessKey e issuedAt anuláveis, cria clientDocument, e o índice único só vale com number preenchido", async (t) => {
  await t.test("banco novo: colunas anuláveis, clientDocument existe e duas notas pendentes de vendas diferentes coexistem sem número", async () => {
    const db = await testDatabase();
    await requirePendingSchema(db);
    const org = await addOrganization(db, "org-req013");
    const client = await clientWith(db, org, "Maria Souza");
    const a = await installmentSale(db, org, client);
    const b = await installmentSale(db, org, client);

    // Dado: duas notas pendentes, vendas diferentes, sem número nem série.
    await insertFiscal(db, org, a.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF_DIGITOS });
    await insertFiscal(db, org, b.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF_DIGITOS });
    const pending = await rows(db, sql`select * from fiscal_documents where organization_id = ${org} and number is null`);
    assert.equal(pending.length, 2, "as duas notas pendentes sem número coexistem");
    assert.ok(pending.every((row) => row.series === null && row.access_key === null && row.issued_at === null));
    assert.ok(pending.every((row) => row.client_document === CPF_DIGITOS), "clientDocument guarda o documento do cliente");
  });

  await t.test("o índice único continua valendo para nota numerada: dois números iguais na mesma série e empresa são recusados", async () => {
    const db = await testDatabase();
    await requirePendingSchema(db);
    const org = await addOrganization(db, "org-req013-indice");
    const client = await clientWith(db, org, "Maria Souza");
    const a = await installmentSale(db, org, client);
    const b = await installmentSale(db, org, client);
    await insertFiscal(db, org, a.saleId, { status: "emitida", totalCents: 40_000, number: 1, series: "1", accessKey: "k".repeat(44), issuedAt: "2026-10-20T12:00:00.000Z" });
    await assert.rejects(
      () => insertFiscal(db, org, b.saleId, { status: "emitida", totalCents: 40_000, number: 1, series: "1", accessKey: "j".repeat(44), issuedAt: "2026-10-20T12:00:00.000Z" }),
      (error) => /unique|duplicate|duplicad/i.test(String((error as { cause?: { message?: string } }).cause?.message ?? error)),
      "número 1 da série 1 não pode repetir",
    );
    const [index] = await rows<{ indexdef: string }>(db, sql`select indexdef from pg_indexes where tablename = 'fiscal_documents' and indexname = 'fiscal_documents_org_series_number'`);
    assert.ok(index, "o índice fiscal_documents_org_series_number existe");
    assert.match(index.indexdef, /unique/i);
    assert.match(index.indexdef, /where.*number is not null/i, "o índice é parcial: vale só quando number não é nulo");
  });

  await t.test("banco antigo (colunas NOT NULL e índice cheio) é convertido, mantém a nota já emitida e a migração pode rodar de novo", async () => {
    const client = new PGlite(await mkdtemp(join(tmpdir(), "recebefacil-fiscal-legacy-")));
    await client.waitReady;
    const exec = (statement: string) => client.exec(statement).then(() => undefined);
    const db = drizzle(client, { schema }) as unknown as DB;
    await migrate(exec);
    // Devolve fiscal_documents ao desenho de antes da fase 3.
    await exec("drop table fiscal_documents");
    await exec(`create table fiscal_documents (
      id text primary key,
      organization_id text not null references organizations(id),
      sale_id text not null references sales(id),
      number integer not null,
      series text not null,
      status text not null,
      total_cents integer not null,
      access_key text not null,
      issued_at text not null
    )`);
    await exec("create unique index fiscal_documents_org_series_number on fiscal_documents (organization_id, series, number)");
    const org = await addOrganization(db, "org-req013-antigo");
    const owner = await clientWith(db, org, "Maria Souza");
    const a = await installmentSale(db, org, owner);
    const b = await installmentSale(db, org, owner);
    const c = await installmentSale(db, org, owner);
    await exec(`insert into fiscal_documents values ('antiga', '${org}', '${a.saleId}', 1, '1', 'emitida', 40000, '${"k".repeat(44)}', '2026-09-01T10:00:00.000Z')`);

    await migrate(exec);
    await migrate(exec);

    await requirePendingSchema(db);
    const [old] = await fiscalOf(db, org, a.saleId);
    assert.deepEqual([old.number, old.series, old.status, old.total_cents, old.access_key, old.issued_at], [1, "1", "emitida", 40_000, "k".repeat(44), "2026-09-01T10:00:00.000Z"], "a nota emitida antes da migração fica intacta");
    await insertFiscal(db, org, b.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF_DIGITOS });
    await insertFiscal(db, org, c.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF_DIGITOS });
    assert.equal((await rows(db, sql`select 1 from fiscal_documents where organization_id = ${org} and number is null`)).length, 2);
    const [index] = await rows<{ indexdef: string }>(db, sql`select indexdef from pg_indexes where tablename = 'fiscal_documents' and indexname = 'fiscal_documents_org_series_number'`);
    assert.match(index.indexdef, /where.*number is not null/i, "o índice antigo foi recriado como parcial");
  });
});

// ============================================================================
// REQ-014
// ============================================================================
test("REQ-014: ao quitar a venda por applyPayment nasce uma nota pendente com documento do cliente e total, uma única vez, sem desfazer o pagamento", async (t) => {
  const db = await testDatabase();
  const org = await addOrganization(db, "org-req014");
  const client = await clientWith(db, org, "Maria Souza"); // CPF 390.533.447-05

  await t.test("venda de R$ 400,00 em 2 parcelas: a 1ª parcela não gera nota; ao quitar na 2ª nasce 1 nota pendente com CPF e R$ 400,00", async () => {
    const { saleId, first, second } = await installmentSale(db, org, client);
    await pay(db, org, first);
    assert.equal(await saleStatus(db, saleId), "parcial");
    assert.equal((await fiscalOf(db, org, saleId)).length, 0, "venda ainda não quitada não gera nota");

    await pay(db, org, second);
    assert.equal(await saleStatus(db, saleId), "paga");
    const docs = await fiscalOf(db, org, saleId);
    assert.equal(docs.length, 1, "FEATURE AUSENTE: a venda quitou e nenhuma nota pendente nasceu em applyPayment");
    const [doc] = docs;
    assert.equal(doc.status, "pendente");
    assert.equal(doc.total_cents, 40_000, "o total da venda, R$ 400,00");
    assert.equal(doc.organization_id, org);
    assert.equal(onlyDigits(String(doc.client_document ?? "")), CPF_DIGITOS, "o documento do cliente");
    assert.equal(doc.number, null);
    assert.equal(doc.access_key, null);
    assert.equal(doc.issued_at, null);
  });

  await t.test("venda à vista de R$ 100,00 paga na criação (createSale com paidNow) também nasce com nota pendente de R$ 100,00", async () => {
    const saleId = await createSale(
      db,
      org,
      saleInput(client, { mode: "avista", items: [{ catalogItemId: null, description: "Sérum", kind: "produto", quantity: 1, unitCents: cents(10_000) }], paidNow: { method: "Pix", paidOn: PAID_ON } }),
    );
    assert.equal(await saleStatus(db, saleId), "paga");
    const docs = await fiscalOf(db, org, saleId);
    assert.equal(docs.length, 1, "FEATURE AUSENTE: a venda à vista quitou e nenhuma nota pendente nasceu");
    assert.equal(docs[0].status, "pendente");
    assert.equal(docs[0].total_cents, 10_000);
    assert.equal(onlyDigits(String(docs[0].client_document ?? "")), CPF_DIGITOS);
  });

  await t.test("uma única vez por venda: repetir a mesma chave de pagamento, ou estornar e quitar de novo, não cria segunda nota", async () => {
    const { saleId, first, second } = await installmentSale(db, org, client);
    await pay(db, org, first);
    await pay(db, org, second, { idempotencyKey: "chave-fiscal-1" });
    const [original] = await fiscalOf(db, org, saleId);
    assert.ok(original, "FEATURE AUSENTE: a venda quitou e nenhuma nota pendente nasceu");

    await pay(db, org, second, { idempotencyKey: "chave-fiscal-1" }); // reentrega do mesmo pagamento
    assert.equal((await fiscalOf(db, org, saleId)).length, 1, "mesma chave de idempotência: continua 1 nota");

    await reverseCharge(db, org, second);
    assert.equal(await saleStatus(db, saleId), "parcial");
    await pay(db, org, second); // quita de novo
    assert.equal(await saleStatus(db, saleId), "paga");
    const after = await fiscalOf(db, org, saleId);
    assert.equal(after.length, 1, "estorno e nova quitação: ainda 1 nota para a venda");
    assert.equal(after[0].id, original.id, "é a mesma nota");
  });

  await t.test("savepoint: se criar a nota falha, o pagamento e a baixa da venda permanecem (controle: sem falha a nota nasce)", async () => {
    // Controle primeiro: sem isto, "nenhuma nota" passaria à toa em um sistema que nunca cria nota.
    const control = await paidSale(db, org, client);
    assert.equal((await fiscalOf(db, org, control.saleId)).length, 1, "FEATURE AUSENTE: controle sem falha precisa gerar a nota pendente");

    const failing = await addOrganization(db, "org-req014-savepoint");
    const failingClient = await clientWith(db, failing, "Ana Lima");
    await db.execute(sql.raw(`create or replace function fiscal_boom() returns trigger language plpgsql as $$ begin if new.organization_id = 'org-req014-savepoint' then raise exception 'falha simulada ao criar a nota'; end if; return new; end $$`));
    await db.execute(sql.raw(`create trigger fiscal_boom before insert on fiscal_documents for each row execute function fiscal_boom()`));

    const { saleId, first, second } = await installmentSale(db, failing, failingClient);
    await pay(db, failing, first);
    await assert.doesNotReject(() => pay(db, failing, second), "a falha ao criar a nota não pode derrubar o pagamento");
    const [charge] = await db.select().from(charges).where(eq(charges.id, second));
    assert.equal(charge.status, "paga");
    assert.equal(charge.paidCents, 20_000);
    assert.equal((await db.select().from(payments).where(eq(payments.chargeId, second))).length, 1, "o pagamento foi gravado");
    assert.equal(await saleStatus(db, saleId), "paga", "a venda ficou quitada");
    assert.equal((await fiscalOf(db, failing, saleId)).length, 0, "sem nota, porque a criação falhou");
  });

  await t.test("regra: a emissão manual converte a nota pendente em emitida, sem criar segunda nota", async () => {
    const issueFiscalDocument = await seam<IssueFiscalDocument>("./fiscal", "issueFiscalDocument");
    const { saleId } = await paidSale(db, org, client);
    const [pending] = await fiscalOf(db, org, saleId);
    assert.ok(pending, "FEATURE AUSENTE: a venda quitou e nenhuma nota pendente nasceu");

    const now = new Date("2026-10-21T15:00:00Z");
    const result = await issueFiscalDocument(db, org, saleId, { role: "financeiro", now });
    assert.equal(result.ok, true, JSON.stringify(result));
    const docs = await fiscalOf(db, org, saleId);
    assert.equal(docs.length, 1, "continua uma nota só");
    const [doc] = docs;
    assert.equal(doc.id, pending.id, "a nota pendente virou a emitida");
    assert.equal(doc.status, "emitida");
    assert.equal(doc.total_cents, 40_000);
    assert.ok(Number.isInteger(doc.number) && Number(doc.number) > 0, "ganhou número");
    assert.ok(doc.series, "ganhou série");
    assert.equal(String(doc.access_key).length, 44, "ganhou chave de acesso de 44 caracteres");
    assert.ok(doc.issued_at, "ganhou data de emissão");
    assert.equal(onlyDigits(String(doc.client_document ?? "")), CPF_DIGITOS, "o documento do cliente continua na nota");

    assert.equal(await accepted(() => issueFiscalDocument(db, org, saleId, { role: "financeiro", now })), false, "venda com nota emitida não emite de novo");
    assert.equal((await fiscalOf(db, org, saleId)).length, 1);
  });
});

// ============================================================================
// REQ-015
// ============================================================================
test("REQ-015: a nota pendente aparece na tela fiscal com number, accessKey e issuedAt vazios, e só administrador ou financeiro age sobre ela", async (t) => {
  const db = await testDatabase();
  await requirePendingSchema(db);
  const org = await addOrganization(db, "org-req015");
  const outra = await addOrganization(db, "org-req015-outra");
  const client = await clientWith(db, org, "Maria Souza");
  const a = await installmentSale(db, org, client);
  const b = await installmentSale(db, org, client);
  const c = await installmentSale(db, org, client);
  const pendingA = await insertFiscal(db, org, a.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF_DIGITOS });
  const pendingC = await insertFiscal(db, org, c.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF_DIGITOS });
  const emitted = await insertFiscal(db, org, b.saleId, { status: "emitida", totalCents: 40_000, number: 7, series: "1", accessKey: "k".repeat(44), issuedAt: "2026-10-01T10:00:00.000Z", clientDocument: CPF_DIGITOS });
  const alheio = await clientWith(db, outra, "Carlos Lima");
  const alheia = await installmentSale(db, outra, alheio);
  await insertFiscal(db, outra, alheia.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF_DIGITOS });

  await t.test("a nota pendente aparece com status pendente, total de R$ 400,00 e number, accessKey e issuedAt vazios; a emitida mostra os dela", async () => {
    const loadFiscalScreen = await seam<LoadFiscalScreen>("./fiscal", "loadFiscalScreen");
    const screen = await loadFiscalScreen(db, org, "administrador");
    const byId = new Map(screen.documents.map((doc) => [doc.id, doc]));
    const pending = byId.get(pendingA);
    assert.ok(pending, "a nota pendente aparece na listagem fiscal");
    assert.equal(pending.status, "pendente");
    assert.equal(pending.saleId, a.saleId);
    assert.equal(pending.totalCents, 40_000);
    assert.equal(pending.number, null, "number vazio");
    assert.equal(pending.accessKey, null, "accessKey vazia");
    assert.equal(pending.issuedAt, null, "issuedAt vazio");
    assert.equal(onlyDigits(pending.clientDocument ?? ""), CPF_DIGITOS);

    const issued = byId.get(emitted);
    assert.ok(issued, "a emitida continua na listagem");
    assert.equal(issued.status, "emitida");
    assert.equal(issued.number, 7);
    assert.equal(issued.accessKey, "k".repeat(44));
    assert.equal(issued.issuedAt, "2026-10-01T10:00:00.000Z");
  });

  await t.test("a listagem é só da empresa: a nota pendente da outra empresa não aparece", async () => {
    const loadFiscalScreen = await seam<LoadFiscalScreen>("./fiscal", "loadFiscalScreen");
    const screen = await loadFiscalScreen(db, org, "administrador");
    assert.equal(screen.documents.length, 3);
    assert.ok(screen.documents.every((doc) => [a.saleId, b.saleId, c.saleId].includes(doc.saleId)));
  });

  await t.test("só administrador e financeiro (fiscal.emitir) podem agir: a tela libera as ações só para eles", async () => {
    for (const [role, expected] of [["administrador", true], ["financeiro", true], ["vendedor", false], ["operador", false]] as const) {
      assert.equal(can(role, "fiscal.emitir"), expected, `pré-condição de access.ts: ${role}`);
    }
    const loadFiscalScreen = await seam<LoadFiscalScreen>("./fiscal", "loadFiscalScreen");
    for (const [role, expected] of [["administrador", true], ["financeiro", true], ["vendedor", false], ["operador", false]] as const) {
      const screen = await loadFiscalScreen(db, org, role);
      assert.equal(screen.canAct, expected, `${role}: canAct`);
      assert.ok(screen.documents.some((doc) => doc.id === pendingA), `${role} ainda vê a nota pendente (só a ação é restrita)`);
    }
  });

  await t.test("vendedor e operador não emitem a nota pendente; administrador e financeiro emitem", async () => {
    const issueFiscalDocument = await seam<IssueFiscalDocument>("./fiscal", "issueFiscalDocument");
    for (const role of ["vendedor", "operador"] as const) {
      assert.equal(await accepted(() => issueFiscalDocument(db, org, a.saleId, { role })), false, `${role} não emite`);
    }
    const [untouched] = await fiscalOf(db, org, a.saleId);
    assert.equal(untouched.status, "pendente", "a nota segue pendente depois das tentativas recusadas");
    assert.equal(untouched.number, null);
    assert.equal((await fiscalOf(db, org, a.saleId)).length, 1);

    assert.equal(await accepted(() => issueFiscalDocument(db, org, a.saleId, { role: "administrador" })), true, "administrador emite");
    assert.equal(await accepted(() => issueFiscalDocument(db, org, c.saleId, { role: "financeiro" })), true, "financeiro emite");
    for (const [saleId, id] of [[a.saleId, pendingA], [c.saleId, pendingC]] as const) {
      const docs = await fiscalOf(db, org, saleId);
      assert.equal(docs.length, 1);
      assert.equal(docs[0].id, id);
      assert.equal(docs[0].status, "emitida");
      assert.ok(docs[0].number !== null && docs[0].access_key && docs[0].issued_at);
    }
    // Os números não se repetem entre as duas notas emitidas.
    const numbers = (await fiscalRows(db, org)).map((row) => row.number);
    assert.equal(new Set(numbers).size, numbers.length);
  });

  await t.test("a nota da outra empresa não é emitida por quem é administrador desta", async () => {
    const issueFiscalDocument = await seam<IssueFiscalDocument>("./fiscal", "issueFiscalDocument");
    assert.equal(await accepted(() => issueFiscalDocument(db, org, alheia.saleId, { role: "administrador" })), false, "venda de outra empresa");
    const [row] = await fiscalOf(db, outra, alheia.saleId);
    assert.equal(row.status, "pendente");
  });
});

// ============================================================================
// REQ-016
// ============================================================================
const WA_BRUNO = "(92) 98888-1001";
const WA_ANA = "(92) 98888-1002";
const TOKEN = "EAAGtestTokenFiscal123456";
const PHONE_NUMBER_ID = "109876543210987";

test("REQ-016: apagar um lead o remove; o documento fiscal é anonimizado (nota fica por retenção legal); o opt-out impede a régua", async (t) => {
  await t.test("lead: apagar remove só aquele lead; lead de outra empresa ou inexistente não é apagado", async () => {
    for (const [role, expected] of [["administrador", true], ["financeiro", false], ["vendedor", false], ["operador", false]] as const) {
      assert.equal(can(role, "clientes.dados"), expected, `pré-condição de access.ts: só o dono tem clientes.dados (${role})`);
    }
    const eraseLead = await seam<EraseLead>("./lead", "eraseLead");
    const db = await testDatabase();
    const org = await addOrganization(db, "org-req016-lead");
    const outra = await addOrganization(db, "org-req016-lead-outra");
    const imovel = await insertCatalog(db, org, { kind: "produto", name: "Apartamento 302", description: "", category: "imóvel", sku: "", priceCents: cents(45_000_000), stockQuantity: null });
    const imovelAlheio = await insertCatalog(db, outra, { kind: "produto", name: "Casa 10", description: "", category: "imóvel", sku: "", priceCents: cents(30_000_000), stockQuantity: null });
    const lead = (organizationId: string, catalogItemId: string, name: string) => {
      const row = { id: randomUUID(), organizationId, catalogItemId, name, whatsapp: "(92) 99111-2233", message: "Quero visitar", createdAt: "2026-10-01T10:00:00.000Z" };
      return db.insert(leads).values(row).then(() => row.id);
    };
    const carlos = await lead(org, imovel, "Carlos Lima");
    const paula = await lead(org, imovel, "Paula Reis");
    const alheio = await lead(outra, imovelAlheio, "Lead de outra empresa");

    await eraseLead(db, org, carlos);
    const left = await db.select().from(leads);
    assert.deepEqual(left.map((row) => row.id).sort(), [paula, alheio].sort(), "só o lead pedido some");
    assert.ok(!JSON.stringify(left).includes("Carlos Lima"), "o nome do lead não sobra em lugar nenhum da tabela");

    await assert.rejects(() => eraseLead(db, org, alheio), (error) => error instanceof DomainError, "lead de outra empresa");
    await assert.rejects(() => eraseLead(db, org, "nao-existe"), (error) => error instanceof DomainError, "lead inexistente");
    assert.equal((await db.select().from(leads)).length, 2, "nada mais foi apagado");
  });

  await t.test("cliente: a nota (pendente e emitida) é mantida por retenção legal, com o documento anonimizado, e o opt-out de lembrete liga", async () => {
    const db = await testDatabase();
    await requirePendingSchema(db);
    const org = await addOrganization(db, "org-req016-cliente");
    const client = await clientWith(db, org, "Bruno Costa", { whatsapp: WA_BRUNO });
    const a = await installmentSale(db, org, client);
    const b = await installmentSale(db, org, client);
    await insertFiscal(db, org, a.saleId, { status: "pendente", totalCents: 40_000, clientDocument: CPF });
    await insertFiscal(db, org, b.saleId, { status: "emitida", totalCents: 40_000, number: 5, series: "1", accessKey: "k".repeat(44), issuedAt: "2026-10-01T10:00:00.000Z", clientDocument: CPF });
    const [before] = await db.select().from(clients).where(eq(clients.id, client));
    assert.equal(before.optOutReminders, false, "pré-condição: sem opt-out");

    assert.equal(await eraseClient(db, org, client), "anonimizado", "com venda, o cliente é anonimizado (não apagado)");

    const docs = await fiscalRows(db, org);
    assert.equal(docs.length, 2, "as duas notas são mantidas por retenção legal");
    const pending = docs.find((doc) => doc.sale_id === a.saleId);
    const issued = docs.find((doc) => doc.sale_id === b.saleId);
    assert.ok(pending && issued);
    assert.deepEqual([pending.status, pending.total_cents], ["pendente", 40_000], "a nota pendente fica como está, menos o documento");
    assert.deepEqual([issued.status, issued.total_cents, issued.number, issued.series, issued.access_key], ["emitida", 40_000, 5, "1", "k".repeat(44)], "a nota emitida fica com número, série e chave");
    for (const doc of docs) {
      const stored = String(doc.client_document ?? "");
      assert.ok(!stored.includes(CPF_DIGITOS), "o CPF só com dígitos não pode sobrar na nota");
      assert.ok(!stored.includes(CPF), "o CPF formatado não pode sobrar na nota");
    }
    const [after] = await db.select().from(clients).where(eq(clients.id, client));
    assert.equal(after.document, "");
    assert.equal(after.optOutReminders, true, "o opt-out de lembrete fica ligado");
  });

  await t.test("régua: depois do apagamento o cliente não recebe lembrete, mesmo que um WhatsApp volte ao cadastro; quem não pediu continua recebendo", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-req016-regua");
    await db.insert(subscriptions).values({ id: "sub-req016", organizationId: org, planCode: "gestao", status: "ativa", trialEndsOn: "2026-01-01", periodEndsOn: "2099-01-01" });
    const bruno = await clientWith(db, org, "Bruno Costa", { whatsapp: WA_BRUNO });
    const ana = await clientWith(db, org, "Ana Lima", { document: "", whatsapp: WA_ANA });
    await installmentSale(db, org, bruno); // primeira parcela vence 17/10/2026
    await installmentSale(db, org, ana);
    await saveWhatsAppSettings(db, { accessToken: TOKEN, phoneNumberId: PHONE_NUMBER_ID }, "teste");

    const sentTo: string[] = [];
    const metaFetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { to: string };
      sentTo.push(body.to);
      return new Response(JSON.stringify({ messaging_product: "whatsapp", contacts: [], messages: [{ id: `wamid.${sentTo.length}` }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    assert.equal(await eraseClient(db, org, bruno), "anonimizado");
    // O erasure limpa o WhatsApp, o que sozinho já calaria a régua. Devolvemos um número ao cadastro para provar que é o opt-out que segura.
    await db.update(clients).set({ whatsapp: WA_BRUNO }).where(eq(clients.id, bruno));

    // 14/10/2026 é 3 dias antes do vencimento (17/10): etapa "antes" devida para as duas cobranças.
    const report = await runReminders(db, { now: new Date("2026-10-14T15:00:00Z"), origin: "https://loja.exemplo.com.br", fetch: metaFetch });
    assert.equal(sentTo.includes("55" + onlyDigits(WA_ANA)), true, "controle: quem não pediu apagamento recebe o lembrete");
    assert.equal(sentTo.includes("55" + onlyDigits(WA_BRUNO)), false, "FEATURE AUSENTE: o cliente apagado ainda recebeu lembrete (opt-out não foi ligado)");
    assert.deepEqual(report, { generated: 1, sent: 1, failed: 0, emailed: 0 }, "só a cobrança da Ana gera lembrete");
  });
});
