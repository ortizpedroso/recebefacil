import { applyOptOut } from "@/lib/cart-recovery";
import { getDb } from "@/lib/db";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ok = await applyOptOut(await getDb(), token).catch(() => false);
  return new Response(ok ? "Pronto: você não recebe mais lembretes de compra." : "Link inválido.", { status: ok ? 200 : 400, headers: { "content-type": "text/plain; charset=utf-8" } });
}
