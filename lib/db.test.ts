import assert from "node:assert/strict";
import test from "node:test";
import { databaseTarget, migrate } from "./db";
import { testDatabase } from "./test-support";

test("em produção o app não sobe com o banco temporário", () => {
  assert.throws(() => databaseTarget({ NODE_ENV: "production" }), /DATABASE_URL/);
  assert.deepEqual(databaseTarget({ NODE_ENV: "production", DATABASE_URL: "postgres://x" }), { kind: "postgres", url: "postgres://x" });
  assert.deepEqual(databaseTarget({ NODE_ENV: "production", RECEBEFACIL_DATA: "/srv/dados" }), { kind: "pglite", dir: "/srv/dados" });
  assert.deepEqual(databaseTarget({}), { kind: "pglite", dir: "/tmp/recebefacil-data" });
});

test("rodar a migração de novo num banco já migrado não falha nem recria a regra da régua", async () => {
  const db = await testDatabase();
  const raw = (db as unknown as { $client: { exec(sql: string): Promise<unknown>; query(sql: string): Promise<{ rows: { oid: number }[] }> } }).$client;
  const before = (await raw.query("select oid from pg_constraint where conname = 'reminder_log_stage_check'")).rows[0].oid;
  await migrate((statement) => raw.exec(statement).then(() => undefined));
  const after = (await raw.query("select oid from pg_constraint where conname = 'reminder_log_stage_check'")).rows[0].oid;
  assert.equal(after, before, "a regra continua a mesma, sem drop e add a cada boot");
});
