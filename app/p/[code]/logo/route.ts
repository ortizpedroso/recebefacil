import { getDb } from "@/lib/db";
import { loadLogo } from "@/lib/logo";
import { organizationOfTarget } from "@/lib/pay-page";
import { readShortCode } from "@/lib/short-link";

export const dynamic = "force-dynamic";

// O logo da empresa dona do link, para a página de pagamento e para a prévia do WhatsApp. Só abre com o código assinado do link.
export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const target = readShortCode((await params).code);
  const db = await getDb();
  const organizationId = target ? await organizationOfTarget(db, target) : null;
  const logo = organizationId ? await loadLogo(db, organizationId) : null;
  if (!logo) return new Response("Logo não encontrado.", { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "content-type": logo.mime,
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
