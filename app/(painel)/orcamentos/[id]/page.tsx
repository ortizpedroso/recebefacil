import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { QuoteActions } from "@/components/quote-actions";
import { Avatar, Card, money, Pill } from "@/components/ui";
import { formatDateBR, todayIn, whatsAppHref } from "@/lib/dates";
import { quoteBadge } from "@/lib/labels";
import { requestOrigin } from "@/lib/pay-link";
import { LINE_LABEL, PAYMENT_LABEL, paymentPlan, paymentSentence, subtotals, type LineKind } from "@/lib/quote";
import { loadQuote } from "@/lib/quotes";
import { clients } from "@/lib/schema";
import { requireSession } from "@/lib/session";
import { quoteLink } from "@/lib/short-link";

export default async function OrcamentoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, org } = await requireSession();
  const today = todayIn(org.timezone);
  const quote = await loadQuote(db, id, today, org.id);
  if (!quote) notFound();
  const [client] = await db.select({ phone: clients.whatsapp }).from(clients).where(eq(clients.id, quote.clientId));
  const link = quoteLink(await requestOrigin(), quote.id);
  const first = quote.clientName.split(" ")[0];
  const whatsapp = client?.phone ? whatsAppHref(client.phone, `Olá, ${first}! Segue o orçamento ${quote.code} de ${quote.companyName}. Veja o que está incluído e aprove por aqui: ${link}`) : null;
  const totals = subtotals(quote.lines);
  let sentence = "";
  try {
    sentence = paymentSentence(paymentPlan(quote.paymentKind, quote.totalCents, today, quote.serviceStart, quote.serviceEnd));
  } catch {}
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/orcamentos" className="text-sm text-slate-500 hover:text-slate-800">
            ← Orçamentos
          </Link>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
            <Avatar name={quote.clientName} className="h-10 w-10 text-sm" />
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{quote.clientName}</h1>
            <Pill badge={quoteBadge(quote.display)} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {quote.code} · {formatDateBR(quote.quotedOn)} · válido até {formatDateBR(quote.validUntil)}
          </p>
        </div>
      </div>
      <QuoteActions quoteId={quote.id} status={quote.display} link={link} whatsapp={whatsapp} />
      {quote.status === "aprovado" && quote.saleId ? (
        <Card className="border-teal-200 bg-teal-50">
          <p className="text-sm font-semibold text-teal-900">Aprovado por {quote.acceptedName}</p>
          <Link href={`/vendas/${quote.saleId}`} className="text-sm font-semibold text-teal-800 underline">
            Ver a venda e as cobranças
          </Link>
        </Card>
      ) : null}
      <Card>
        <ul className="divide-y divide-slate-100">
          {quote.lines.map((line) => (
            <li key={line.id} className={`py-3 ${quote.status === "aprovado" && !line.chosen ? "opacity-50" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">
                    {line.description}
                    {line.removable ? <span className="ml-2 text-xs font-normal text-slate-500">opcional</span> : null}
                    {quote.status === "aprovado" && !line.chosen ? <span className="ml-2 text-xs font-normal text-slate-500">o cliente tirou</span> : null}
                  </p>
                  {line.includes ? <p className="text-[13px] text-slate-500">{line.includes}</p> : null}
                  <p className="text-xs text-slate-400">{LINE_LABEL[line.kind]}</p>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{money(line.quantity * line.unitCents)}</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-sm">
          {(Object.keys(totals) as LineKind[]).filter((kind) => totals[kind] > 0).map((kind) => (
            <p key={kind} className="flex justify-between text-slate-500">
              <span>{LINE_LABEL[kind]}</span>
              <span className="tabular-nums">{money(totals[kind])}</span>
            </p>
          ))}
          <p className="flex justify-between text-base font-bold text-slate-900">
            <span>Total</span>
            <span className="tabular-nums">{money(quote.totalCents)}</span>
          </p>
        </div>
      </Card>
      <Card className="space-y-2 text-sm text-slate-700">
        <p>
          <strong>Pagamento:</strong> {PAYMENT_LABEL[quote.paymentKind]}
        </p>
        {sentence ? <p>{sentence}</p> : null}
        {quote.serviceStart || quote.serviceEnd ? (
          <p>
            <strong>Serviço:</strong> {quote.serviceStart ? formatDateBR(quote.serviceStart) : "—"} a {quote.serviceEnd ? formatDateBR(quote.serviceEnd) : "—"}
          </p>
        ) : null}
        {quote.notIncluded ? (
          <p>
            <strong>Não incluído:</strong> {quote.notIncluded}
          </p>
        ) : null}
        {quote.notes ? <p>{quote.notes}</p> : null}
      </Card>
    </div>
  );
}
