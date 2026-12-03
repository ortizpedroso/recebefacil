import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import { MIGRATION_STATEMENTS, SCHEMA_SQL } from "./sql";

export type DB = NodePgDatabase<typeof schema>;

const globalDb = globalThis as unknown as { recebefacilDb?: Promise<DB> };

export function dataDir() {
  return process.env.RECEBEFACIL_DATA || "/tmp/recebefacil-data";
}

export async function migrate(exec: (statement: string) => Promise<void>) {
  const statements = [
    ...SCHEMA_SQL.split(";")
      .map((statement) => statement.trim())
      .filter(Boolean),
    ...MIGRATION_STATEMENTS,
  ];
  for (const statement of statements) {
    await exec(statement);
  }
}

export async function openIsolatedDatabase(dir: string): Promise<DB> {
  mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  await client.waitReady;
  const db = drizzlePglite(client, { schema }) as unknown as DB;
  await migrate((statement) => client.exec(statement).then(() => undefined));
  return db;
}

export type DatabaseTarget = { kind: "postgres"; url: string } | { kind: "pglite"; dir: string };

// Em produção o banco precisa sobreviver a um reinício: Postgres, ou PGlite numa pasta persistente escolhida de propósito.
export function databaseTarget(env: Record<string, string | undefined> = process.env): DatabaseTarget {
  if (env.DATABASE_URL) return { kind: "postgres", url: env.DATABASE_URL };
  if (env.RECEBEFACIL_DATA) return { kind: "pglite", dir: env.RECEBEFACIL_DATA };
  if (env.NODE_ENV === "production") {
    throw new Error("Defina DATABASE_URL (Postgres) ou RECEBEFACIL_DATA (uma pasta que persiste entre reinícios). Sem isso os dados se perdem a cada reinício.");
  }
  return { kind: "pglite", dir: dataDir() };
}

// Duas instâncias subindo juntas migrariam ao mesmo tempo; a trava do Postgres faz uma esperar a outra.
const MIGRATION_LOCK = 727274;

async function openDatabase(): Promise<DB> {
  const target = databaseTarget();
  if (target.kind === "pglite") return openIsolatedDatabase(target.dir);
  const pool = new pg.Pool({ connectionString: target.url, max: 4 });
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await migrate(async (statement) => {
      await client.query(statement);
    });
  } finally {
    await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => undefined);
    client.release();
  }
  return drizzlePg(pool, { schema });
}

// Uma falha ao abrir não fica guardada: a próxima requisição tenta de novo em vez de herdar o erro para sempre.
export function getDb(): Promise<DB> {
  if (!globalDb.recebefacilDb) {
    globalDb.recebefacilDb = openDatabase().catch((error) => {
      globalDb.recebefacilDb = undefined;
      throw error;
    });
  }
  return globalDb.recebefacilDb;
}
