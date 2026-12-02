import { safeEqual } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { runReminders } from "@/lib/reminder";
import { cronSecret } from "@/lib/secret";

export const dynamic = "force-dynamic";

// Chamado uma vez por dia por um agendador externo (ver o README). A origem do link vem da variável de ambiente do deploy.
export async function POST(request: Request) {
  if (!safeEqual(request.headers.get("x-cron-secret") ?? "", cronSecret())) return Response.json({ error: "Não autorizado." }, { status: 401 });
  const origin = process.env.APP_ORIGIN;
  if (!origin) return Response.json({ error: "Origem do deploy não configurada." }, { status: 500 });
  const report = await runReminders(await getDb(), { now: new Date(), origin: origin.replace(/\/+$/, ""), fetch: globalThis.fetch });
  return Response.json(report);
}
