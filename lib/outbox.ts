import { randomUUID } from "node:crypto";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import type { DB } from "./db";
import { outboxEvents } from "./schema";

// Outbox transacional (fundação de confiança, spec v2): o evento nasce na mesma
// transação do fato que o gerou (ex.: recebimento confirmado). Se a transação
// volta atrás, o evento não existe; se ela confirma, o evento está gravado e
// será processado com retry — nunca "o dinheiro entrou mas o aviso sumiu".
// A fila mora no Postgres (fonte única da verdade); o worker que chama
// processOutbox pode ser o cron de hoje e o BullMQ/Redis de amanhã, sem mudar
// o modelo de dados nem os produtores.

export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type OutboxHandler = (event: OutboxEvent) => Promise<void>;

export const OUTBOX_MAX_ATTEMPTS = 5;

// Espera entre tentativas: 1min, 5min, 25min, 2h, teto de 6h. Falha passageira
// (SMTP fora, API lenta) se resolve sozinha; falha permanente vira fila de mortos.
export function outboxBackoffMs(attempts: number): number {
  const minutes = [1, 5, 25, 120, 360];
  return minutes[Math.min(Math.max(attempts, 1), minutes.length) - 1] * 60_000;
}

export type EnqueueOutboxInput = {
  organizationId: string;
  topic: string;
  // Mesma chave = mesmo evento: webhook duplicado ou retry não enfileira de novo.
  dedupeKey: string;
  payload: Record<string, unknown>;
  availableAt?: Date;
  now?: Date;
};

// Dentro da transação do fato. Devolve o id do evento, ou null se já existia.
export async function enqueueOutbox(tx: DB, input: EnqueueOutboxInput): Promise<string | null> {
  const now = input.now ?? new Date();
  const [inserted] = await tx
    .insert(outboxEvents)
    .values({
      id: randomUUID(),
      organizationId: input.organizationId,
      topic: input.topic,
      dedupeKey: input.dedupeKey,
      payload: JSON.stringify(input.payload),
      status: "pendente",
      attempts: 0,
      availableAt: (input.availableAt ?? now).toISOString(),
      lastError: "",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      processedAt: null,
    })
    .onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.topic, outboxEvents.dedupeKey] })
    .returning({ id: outboxEvents.id });
  return inserted?.id ?? null;
}

// Reserva os eventos vencidos marcando "processando" numa instrução só, com
// skip locked: dois workers ao mesmo tempo nunca pegam o mesmo evento.
async function claimDueOutbox(db: DB, now: Date, limit: number, topics?: string[]): Promise<OutboxEvent[]> {
  const at = now.toISOString();
  return db
    .update(outboxEvents)
    .set({ status: "processando", attempts: sql`${outboxEvents.attempts} + 1`, updatedAt: at })
    .where(
      sql`${outboxEvents.id} in (
        select id from outbox_events
        where status = 'pendente' and available_at <= ${at}
          ${topics?.length ? sql`and topic in (${sql.join(topics.map((topic) => sql`${topic}`), sql`, `)})` : sql``}
        order by available_at, created_at
        limit ${limit}
        for update skip locked
      )`,
    )
    .returning();
}

export type OutboxReport = { claimed: number; done: number; retried: number; dead: number };

// Processa um lote. Tópico sem handler não é descartado em silêncio: conta como
// falha, tenta de novo com espera e, no limite, vai para a fila de mortos visível.
export async function processOutbox(
  db: DB,
  handlers: Record<string, OutboxHandler>,
  options: { now?: Date; limit?: number; maxAttempts?: number; topics?: string[] } = {},
): Promise<OutboxReport> {
  const now = options.now ?? new Date();
  const maxAttempts = options.maxAttempts ?? OUTBOX_MAX_ATTEMPTS;
  const events = await claimDueOutbox(db, now, options.limit ?? 50, options.topics);
  const report: OutboxReport = { claimed: events.length, done: 0, retried: 0, dead: 0 };
  for (const event of events) {
    const at = now.toISOString();
    try {
      const handler = handlers[event.topic];
      if (!handler) throw new Error(`Sem consumidor para o tópico ${event.topic}.`);
      await handler(event);
      await db
        .update(outboxEvents)
        .set({ status: "concluido", lastError: "", processedAt: at, updatedAt: at })
        .where(eq(outboxEvents.id, event.id));
      report.done += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (event.attempts >= maxAttempts) {
        await db
          .update(outboxEvents)
          .set({ status: "morto", lastError: message, updatedAt: at })
          .where(eq(outboxEvents.id, event.id));
        report.dead += 1;
      } else {
        await db
          .update(outboxEvents)
          .set({
            status: "pendente",
            lastError: message,
            availableAt: new Date(now.getTime() + outboxBackoffMs(event.attempts)).toISOString(),
            updatedAt: at,
          })
          .where(eq(outboxEvents.id, event.id));
        report.retried += 1;
      }
    }
  }
  return report;
}

// Fila de mortos visível: evento que esgotou as tentativas aparece aqui com o
// motivo, em vez de sumir. É a base do alerta de fila da observabilidade.
export async function listDeadOutbox(db: DB, organizationId?: string): Promise<OutboxEvent[]> {
  const where = organizationId
    ? and(eq(outboxEvents.status, "morto"), eq(outboxEvents.organizationId, organizationId))
    : eq(outboxEvents.status, "morto");
  return db.select().from(outboxEvents).where(where).orderBy(asc(outboxEvents.createdAt));
}

export async function countPendingOutbox(db: DB, now: Date = new Date()): Promise<number> {
  const rows = await db
    .select({ id: outboxEvents.id })
    .from(outboxEvents)
    .where(and(eq(outboxEvents.status, "pendente"), lte(outboxEvents.availableAt, now.toISOString())));
  return rows.length;
}
