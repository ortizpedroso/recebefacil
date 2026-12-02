import { loadLogo } from "@/lib/logo";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

// O logo da empresa da sessão. A versão na URL (?v=) troca quando o logo muda, então o cache nunca fica velho.
export async function GET() {
  const { db, org } = await requireSession();
  const logo = await loadLogo(db, org.id);
  if (!logo) return new Response("Logo não encontrado.", { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "content-type": logo.mime,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
