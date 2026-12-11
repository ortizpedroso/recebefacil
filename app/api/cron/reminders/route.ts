import { safeEqual } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { logWarning } from "@/lib/log";
import { runQuoteFollowups } from "@/lib/quote-followup";
import { runReminders } from "@/lib/reminder";
import { cronSecret } from "@/lib/secret";

export const dynamic = "force-dynamic";

// Chamado uma vez por dia por um agendador externo (ver o README). A origem do link vem da variável de ambiente do deploy.
export async function POST(request: Request) {
  if (!safeEqual(request.headers.get("x-cron-secret") ?? "", cronSecret())) return Response.json({ error: "Não autorizado." }, { status: 401 });
  const origin = process.env.APP_ORIGIN;
  if (!origin) return Response.json({ error: "Origem do deploy não configurada." }, { status: 500 });
  const db = await getDb();
  const cleanOrigin = origin.replace(/\/+$/, "");
  const report = await runReminders(db, { now: new Date(), origin: cleanOrigin, fetch: globalThis.fetch });
  // A retomada de orçamentos é um extra: se falhar, o relatório das cobranças segue igual.
  const quoteFollowups = await runQuoteFollowups(db, { now: new Date(), origin: cleanOrigin }).catch((error) => {
    logWarning("orcamento.retomada", error);
    return null;
  });
  return Response.json({ ...report, quoteFollowups });
}
