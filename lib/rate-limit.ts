import { randomUUID } from "node:crypto";
import { and, count, eq, gt, lte } from "drizzle-orm";
import type { DB } from "./db";
import { attempts } from "./schema";

// Os limites ficam no banco: valem igual em todas as instâncias e sobrevivem a um reinício.
export type Window = { limit: number; ms: number };

const HOUR = 60 * 60 * 1000;
export const FORM_LIMIT: Window = { limit: 10, ms: HOUR };
export const SIGN_IN_IP: Window = { limit: 30, ms: HOUR };
export const SIGN_IN_ACCOUNT: Window = { limit: 10, ms: 15 * 60 * 1000 };
export const SIGN_UP_IP: Window = { limit: 10, ms: HOUR };
export const RESET_IP: Window = { limit: 10, ms: HOUR };
export const RESET_ACCOUNT: Window = { limit: 3, ms: HOUR };
export const VERIFY_ACCOUNT: Window = { limit: 3, ms: HOUR };

export async function recentAttempts(db: DB, key: string, window: Window, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - window.ms).toISOString();
  await db.delete(attempts).where(and(eq(attempts.key, key), lte(attempts.at, cutoff)));
  const [row] = await db.select({ total: count() }).from(attempts).where(and(eq(attempts.key, key), gt(attempts.at, cutoff)));
  return Number(row?.total ?? 0);
}

export async function recordAttempt(db: DB, key: string, now: Date = new Date()): Promise<void> {
  await db.insert(attempts).values({ id: randomUUID(), key, at: now.toISOString() });
}

// Conta e registra. Pedido recusado não conta, então quem insiste não prolonga o próprio bloqueio.
export async function allowAttempt(db: DB, key: string, window: Window, now: Date = new Date()): Promise<boolean> {
  if ((await recentAttempts(db, key, window, now)) >= window.limit) return false;
  await recordAttempt(db, key, now);
  return true;
}
