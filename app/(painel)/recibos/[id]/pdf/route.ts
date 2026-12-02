import { and, eq } from "drizzle-orm";
import { loadLogo } from "@/lib/logo";
import { receiptNumber } from "@/lib/recibo-avulso";
import { receipts } from "@/lib/schema";
import { requireSession } from "@/lib/session";
import { renderReceiptPdf } from "@/components/recibo-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, org } = await requireSession();
  const [receipt] = await db.select().from(receipts).where(and(eq(receipts.organizationId, org.id), eq(receipts.id, id)));
  if (!receipt) return new Response("Recibo não encontrado.", { status: 404 });
  const logo = await loadLogo(db, org.id);
  const pdf = await renderReceiptPdf({ receipt, org, logo });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="recibo-${receiptNumber(receipt.id)}.pdf"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}