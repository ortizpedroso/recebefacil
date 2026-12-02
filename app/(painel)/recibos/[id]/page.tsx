import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { and, eq } from "drizzle-orm";
import { DeleteReceiptButton, EditReceiptButton } from "@/components/edit-receipt";
import { PrintButton } from "@/components/print-button";
import { secondaryButtonClass } from "@/components/ui";
import { canMember } from "@/lib/access";
import { formatDateBR } from "@/lib/dates";
import { documentLabel } from "@/lib/documents";
import { logoVersion } from "@/lib/logo";
import { DEFAULT_RECEIPT_TEXT } from "@/lib/receipt-default-text";
import { receiptBody, receiptNumber } from "@/lib/recibo-avulso";
import { receipts } from "@/lib/schema";
import { requireSession } from "@/lib/session";

export default async function ReciboAvulsoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const { db, org } = session;
  const canEdit = canMember(session, "recibos.criar");
  const [receipt] = await db.select().from(receipts).where(and(eq(receipts.organizationId, org.id), eq(receipts.id, id)));
  if (!receipt) notFound();
  const logo = await logoVersion(db, org.id);
  const body = receiptBody(receipt, org);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href="/recibos" className="text-sm text-slate-500 hover:text-slate-800">
          ← Voltar
        </Link>
        <div className="flex flex-wrap gap-2">
          <Link href="/recibos" className={secondaryButtonClass}>
            Ver recibos
          </Link>
          {/* Link comum: o PDF vem de uma rota que responde com o arquivo, não de uma página. */}
          <a href={`/recibos/${receipt.id}/pdf`} download className={secondaryButtonClass}>
            <Download className="h-4 w-4" />
            Baixar PDF
          </a>
          <PrintButton label="Imprimir recibo" />
          {canEdit ? <EditReceiptButton receipt={receipt} defaultText={org.receiptText.trim() || DEFAULT_RECEIPT_TEXT} /> : null}
          {canEdit ? <DeleteReceiptButton id={receipt.id} /> : null}
        </div>
      </div>
      <article className="space-y-5 rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="space-y-1 border-b border-slate-200 pb-4 text-center">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/logo?v=${encodeURIComponent(logo)}`} alt={org.tradeName} className="mx-auto mb-2 h-16 max-w-56 object-contain" />
          ) : (
            <h1 className="text-xl font-bold text-slate-900">{org.tradeName}</h1>
          )}
          {org.legalName && (logo || org.legalName !== org.tradeName) ? <p className="text-sm text-slate-600">{org.legalName}</p> : null}
          {org.document ? <p className="text-sm text-slate-600">{documentLabel(org.document)} {org.document}</p> : null}
          {org.address ? <p className="text-sm text-slate-600">{org.address}</p> : null}
          {org.phone ? <p className="text-sm text-slate-600">{org.phone}</p> : null}
        </header>
        <div className="text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Recibo</p>
          <p className="text-lg font-bold tabular-nums text-slate-900">Nº {receiptNumber(receipt.id)}</p>
        </div>
        <p lang="pt-BR" className="whitespace-pre-line py-6 indent-12 text-justify text-base leading-8 text-slate-800 print:text-[12pt] print:leading-[1.7]">{body}</p>
        <div className="flex flex-col items-center pt-16 text-center">
          <div className="w-64 border-t border-slate-900" />
          <p className="mt-1 text-sm font-semibold text-slate-900">{org.tradeName}</p>
          {org.document ? <p className="text-[13px] text-slate-600">{documentLabel(org.document)} {org.document}</p> : null}
          <p className="text-[13px] text-slate-600">{formatDateBR(receipt.paidOn)}</p>
        </div>
      </article>
    </div>
  );
}