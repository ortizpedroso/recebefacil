import Link from "next/link";
import { count, desc, eq } from "drizzle-orm";
import { NewReceiptButton } from "@/components/new-receipt";
import { ReceiptRowMenu } from "@/components/receipt-row-menu";
import { Empty, money, Title } from "@/components/ui";
import { canMember } from "@/lib/access";
import { formatDateBR, todayIn } from "@/lib/dates";
import { receiptNumber } from "@/lib/recibo-avulso";
import { DEFAULT_RECEIPT_TEXT } from "@/lib/receipt-default-text";
import { receipts } from "@/lib/schema";
import { requireSession } from "@/lib/session";

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined, max: number) => (Array.isArray(value) ? value[0] : value)?.slice(0, max).trim() || undefined;

const PAGE_SIZE = 20;

export default async function RecibosPage({ searchParams }: { searchParams: Promise<Params> }) {
  const query = await searchParams;
  const session = await requireSession();
  const { db, org } = session;
  const canCreate = canMember(session, "recibos.criar");
  const today = todayIn(org.timezone);
  const clientName = first(query.cliente, 120);
  const amount = first(query.valor, 20);
  const description = first(query.referente, 500);
  const defaultText = org.receiptText.trim() || DEFAULT_RECEIPT_TEXT;
  const prefill = canCreate && (clientName || amount || description) ? { clientName, amount, description } : undefined;

  const rawPage = Number.parseInt(String(query.page ?? "1"), 10);
  const [{ total }] = await db.select({ total: count() }).from(receipts).where(eq(receipts.organizationId, org.id));
  const totalReceipts = Number(total);
  const totalPages = Math.max(1, Math.ceil(totalReceipts / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number.isFinite(rawPage) ? rawPage : 1), totalPages);
  const rows = await db
    .select()
    .from(receipts)
    .where(eq(receipts.organizationId, org.id))
    .orderBy(desc(receipts.createdAt), desc(receipts.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);

  const pageHref = (target: number) => (target > 1 ? `/recibos?page=${target}` : "/recibos");

  return (
    <div className="space-y-4">
      <Title
        hint={totalReceipts === 0 ? "Nenhum recibo avulso ainda." : `${totalReceipts} recibo${totalReceipts === 1 ? "" : "s"} avulso${totalReceipts === 1 ? "" : "s"}`}
        action={canCreate ? <NewReceiptButton today={today} defaultText={defaultText} prefill={prefill} /> : undefined}
      >
        Recibos
      </Title>
      {rows.length === 0 ? (
        <Empty title="Você ainda não fez nenhum recibo avulso" action={canCreate ? <NewReceiptButton today={today} defaultText={defaultText} first /> : undefined}>
          Preencha o cliente, o valor e a que se refere. O recibo sai pronto para imprimir, sem precisar de venda nem de cobrança.
        </Empty>
      ) : (
        <>
          <div className="space-y-2">
            {rows.map((row) => (
              <div key={row.id} className="flex items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white pr-2 shadow-sm hover:border-slate-300">
                <Link href={`/recibos/${row.id}`} className={`flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4 pl-4 ${canCreate ? "" : "pr-2"}`}>
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block truncate font-semibold text-slate-900">{row.clientName}</span>
                    <span className="block truncate text-[13px] text-slate-500">
                      <span className="tabular-nums">{receiptNumber(row.id)}</span> · {row.description}
                    </span>
                  </span>
                  <span className="flex items-baseline gap-4">
                    <span className="text-[13px] text-slate-500">{formatDateBR(row.paidOn)}</span>
                    <span className="min-w-24 text-right text-sm font-semibold tabular-nums text-slate-900">{money(row.amountCents)}</span>
                  </span>
                </Link>
                {canCreate ? (
                  <ReceiptRowMenu
                    receipt={{ id: row.id, clientName: row.clientName, clientDocument: row.clientDocument, amountCents: row.amountCents, description: row.description, paidOn: row.paidOn, text: row.text }}
                    defaultText={defaultText}
                  />
                ) : null}
              </div>
            ))}
          </div>
          {totalPages > 1 ? (
            <div className="flex items-center justify-between gap-3 text-sm">
              {page > 1 ? (
                <Link href={pageHref(page - 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 hover:border-slate-300">
                  ← Anterior
                </Link>
              ) : (
                <span className="px-3 py-2 text-slate-300">← Anterior</span>
              )}
              <span className="text-slate-500">
                Página {page} de {totalPages}
              </span>
              {page < totalPages ? (
                <Link href={pageHref(page + 1)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 hover:border-slate-300">
                  Próxima →
                </Link>
              ) : (
                <span className="px-3 py-2 text-slate-300">Próxima →</span>
              )}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
