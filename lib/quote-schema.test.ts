import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { migrate } from "./db";
import { DECLINE_LABEL, DECLINE_REASONS, MAX_DECLINE_NOTE, parseDecline } from "./quote";

// Banco como a versão anterior deixou: quotes sem as colunas de retomada e sem quote_followups.
const LEGACY = `
create table organizations (id text primary key, viewer_key text not null unique, trade_name text not null, legal_name text not null, document text not null, email text not null, phone text not null, address text not null, timezone text not null, asaas_environment text not null, asaas_connected boolean not null, asaas_synced_at text, created_at text not null);
create table quotes (id text primary key, organization_id text not null references organizations(id), code text not null, client_id text, status text not null, quoted_on text not null, valid_until text not null, payment_kind text not null, total_cents integer not null, revision integer not null default 1, created_at text not null, updated_at text not null);
insert into organizations values ('org', 'v', 'T', 'T', '0', 'e', 'p', 'a', 'America/Manaus', 'demonstracao', false, null, '2026-01-01');
insert into quotes values ('q1', 'org', 'ORC-0001', null, 'enviado', '2026-01-02', '2026-01-12', 'entrega', 5000, 2, '2026-01-02', '2026-01-02');
`;

async function open(legacy: boolean) {
  const client = new PGlite(await mkdtemp(join(tmpdir(), "recebefacil-qschema-")));
  await client.waitReady;
  if (legacy) await client.exec(LEGACY);
  const exec = (statement: string) => client.exec(statement).then(() => undefined);
  return { client, exec };
}

test("migrar duas vezes o mesmo banco não falha e cria colunas, tabela e índices", async () => {
  const { client, exec } = await open(false);
  await migrate(exec);
  await migrate(exec);
  const cols = await client.query<{ column_name: string }>("select column_name from information_schema.columns where table_name = 'quotes' and column_name in ('followup_from','followup_paused_at','decline_reason','decline_note')");
  assert.equal(cols.rows.length, 4);
  const idx = await client.query<{ indexname: string }>("select indexname from pg_indexes where tablename = 'quote_followups'");
  const names = idx.rows.map((r) => r.indexname);
  assert.ok(names.includes("quote_followups_once") && names.includes("quote_followups_org"));
});

test("banco antigo sem as colunas ganha defaults e preserva as linhas", async () => {
  const { client, exec } = await open(true);
  await migrate(exec);
  await migrate(exec);
  const { rows } = await client.query<Record<string, unknown>>("select * from quotes");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].code, "ORC-0001");
  assert.equal(rows[0].revision, 2);
  assert.equal(rows[0].followup_from, null);
  assert.equal(rows[0].followup_paused_at, null);
  assert.equal(rows[0].decline_reason, "");
  assert.equal(rows[0].decline_note, "");
});

test("quote_followups aceita um toque por orçamento, versão, etapa e canal", async () => {
  const { client, exec } = await open(true);
  await migrate(exec);
  const insert = (id: string, revision: number, channel: string) => client.query("insert into quote_followups values ($1, 'org', 'q1', $2, 'lembrete', $3, '2026-01-05')", [id, revision, channel]);
  await insert("f1", 2, "email");
  await assert.rejects(insert("f2", 2, "email"));
  await insert("f3", 3, "email");
  await insert("f4", 2, "whatsapp");
});

test("parseDecline descarta motivo desconhecido, apara e corta a nota", () => {
  assert.deepEqual(parseDecline({ reason: "preco", note: "  caro demais  " }), { reason: "preco", note: "caro demais" });
  assert.deepEqual(parseDecline({ reason: "xyz", note: 5 }), { reason: "", note: "" });
  assert.deepEqual(parseDecline({}), { reason: "", note: "" });
  assert.equal(parseDecline({ note: "a".repeat(900) }).note.length, MAX_DECLINE_NOTE);
  for (const reason of DECLINE_REASONS) assert.equal(parseDecline({ reason }).reason, reason);
  assert.ok(DECLINE_REASONS.every((reason) => DECLINE_LABEL[reason]));
});

test("apagar o orçamento apaga os retornos gravados, para que voltar à imagem anterior não trave a exclusão", async () => {
  const { client, exec } = await open(true);
  await migrate(exec);
  await client.query("insert into quote_followups values ('f1', 'org', 'q1', 2, 'lembrete', 'email', '2026-01-05')");
  await client.query("delete from quotes where id = 'q1'");
  const left = await client.query<{ n: number }>("select count(*)::int as n from quote_followups");
  assert.equal(left.rows[0].n, 0);
});
