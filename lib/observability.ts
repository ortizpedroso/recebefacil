import { asc, eq, gte, sql } from "drizzle-orm";
import type { DB } from "./db";
import { redactSecrets } from "./log";
import { errorEvents, outboxEvents } from "./schema";

// Observabilidade (fundação de confiança, spec v2): erro de dinheiro/fila
// alerta humano, segredo nunca em log nem em alerta. O relatório de saúde é
// montado do banco (fonte única da verdade) e consumido pelo cron horário:
// fila de mortos, pendente velho demais e erro repetido viram alerta com
// motivo em português simples, em vez de sumirem no log.

export type HealthAlert = { level: "critico" | "atencao"; code: string; message: string };

export type HealthReport = {
  at: string;
  ok: boolean;
  outbox: { pendente: number; processando: number; concluido: number; morto: number; oldestPendingMinutes: number | null };
  dead: { topic: string; attempts: number; lastError: string; createdAt: string }[];
  errorsLast24h: { total: number; byScope: { scope: string; count: number }[] };
  alerts: HealthAlert[];
};

// Pendente vencido há mais de 1h significa worker/cron parado ou consumidor
// travado: o cron horário já deveria ter consumido.
export const PENDING_STALE_MINUTES = 60;
// Erro repetido no mesmo escopo em 24h é sintoma, não ruído.
export const ERROR_SPIKE_24H = 10;

export async function healthReport(db: DB, now: Date = new Date()): Promise<HealthReport> {
  const counts = await db
    .select({ status: outboxEvents.status, count: sql<number>`count(*)::int` })
    .from(outboxEvents)
    .groupBy(outboxEvents.status);
  const byStatus = { pendente: 0, processando: 0, concluido: 0, morto: 0 };
  for (const row of counts) byStatus[row.status] = row.count;

  const [oldest] = await db
    .select({ availableAt: outboxEvents.availableAt })
    .from(outboxEvents)
    .where(eq(outboxEvents.status, "pendente"))
    .orderBy(asc(outboxEvents.availableAt))
    .limit(1);
  const oldestPendingMinutes = oldest
    ? Math.max(0, Math.floor((now.getTime() - new Date(oldest.availableAt).getTime()) / 60_000))
    : null;

  const deadRows = await db
    .select()
    .from(outboxEvents)
    .where(eq(outboxEvents.status, "morto"))
    .orderBy(asc(outboxEvents.createdAt))
    .limit(20);

  const since = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const errorRows = await db
    .select({ scope: errorEvents.scope, count: sql<number>`count(*)::int` })
    .from(errorEvents)
    .where(gte(errorEvents.createdAt, since))
    .groupBy(errorEvents.scope)
    .orderBy(sql`count(*) desc`);
  const errorsTotal = errorRows.reduce((sum, row) => sum + row.count, 0);

  const alerts: HealthAlert[] = [];
  if (byStatus.morto > 0) {
    alerts.push({
      level: "critico",
      code: "outbox.morto",
      message: `${byStatus.morto} evento(s) na fila de mortos: esgotaram as tentativas e precisam de revisão humana.`,
    });
  }
  if (oldestPendingMinutes !== null && oldestPendingMinutes > PENDING_STALE_MINUTES) {
    alerts.push({
      level: "atencao",
      code: "outbox.parado",
      message: `Evento pendente esperando há ${oldestPendingMinutes} minutos: o cron/worker pode estar parado.`,
    });
  }
  for (const row of errorRows) {
    if (row.count >= ERROR_SPIKE_24H) {
      alerts.push({
        level: "atencao",
        code: "erros.repetidos",
        message: `${row.count} erros em "${row.scope}" nas últimas 24 horas.`,
      });
    }
  }

  return {
    at: now.toISOString(),
    ok: alerts.every((alert) => alert.level !== "critico"),
    outbox: { ...byStatus, oldestPendingMinutes },
    dead: deadRows.map((row) => ({
      topic: row.topic,
      attempts: row.attempts,
      lastError: redactSecrets(row.lastError).slice(0, 300),
      createdAt: row.createdAt,
    })),
    errorsLast24h: { total: errorsTotal, byScope: errorRows },
    alerts,
  };
}

// Entrega do alerta: webhook opcional por ambiente (ALERT_WEBHOOK_URL), para
// plugar no canal que a operação já usa. Sem URL, o alerta fica no log
// estruturado e na resposta do cron. Nunca derruba quem chamou.
export async function sendHealthAlerts(
  report: HealthReport,
  options: { url?: string; fetchImpl?: typeof fetch } = {},
): Promise<{ sent: boolean; reason: string }> {
  if (report.alerts.length === 0) return { sent: false, reason: "sem alertas" };
  const url = options.url ?? process.env.ALERT_WEBHOOK_URL ?? "";
  for (const alert of report.alerts) {
    console.error(JSON.stringify({ scope: "alerta", ...alert, at: report.at }));
  }
  if (!url) return { sent: false, reason: "ALERT_WEBHOOK_URL não configurada; alerta só no log" };
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: report.alerts.map((alert) => `[${alert.level}] ${alert.message}`).join("\n"),
        alerts: report.alerts,
        outbox: report.outbox,
        errorsLast24h: report.errorsLast24h,
        at: report.at,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return { sent: false, reason: `webhook respondeu ${response.status}` };
    return { sent: true, reason: "webhook entregue" };
  } catch (error) {
    return { sent: false, reason: redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 200) };
  }
}
