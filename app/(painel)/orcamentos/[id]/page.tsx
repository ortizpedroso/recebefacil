import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { FollowupToggle, QuoteActions } from "@/components/quote-actions";
import { Avatar, Card, money, Pill } from "@/components/ui";
import { formatDateBR, todayIn, whatsAppHref } from "@/lib/dates";
import { quoteBadge } from "@/lib/labels";
import { requestOrigin } from "@/lib/pay-link";
import { DECLINE_LABEL, LINE_LABEL, mixesKinds, PAYMENT_LABEL, paymentPlan, paymentSentence, subtotals, type LineKind } from "@/lib/quote";
import { loadQuote, UNNAMED_CLIENT } from "@/lib/quotes";
import { quoteShareText } from "@/lib/quote-send";
import { moneyStatement } from "@/lib/quote-notify";
import { followupState, nextFollowup } from "@/lib/quote-followup";
import { EMAIL_PATTERN } from "@/lib/reminder-email";
import { charges, clients, quoteFollowups } from "@/lib/schema";
import { requireSession } from "@/lib/session";
import { quoteLink } from "@/lib/short-link";

export default async function OrcamentoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, org } = await requireSession();
  const today = todayIn(org.timezone);
  const quote = await loadQuote(db, id, today, org.id);
  if (!quote) notFound();
  const [client] = quote.clientId ? await db.select({ phone: clients.whatsapp }).from(clients).where(eq(clients.id, quote.clientId)) : [{ phone: quote.contactPhone }];
  const link = quoteLink(await requestOrigin(), quote.id);
  const first = quote.clientName.split(" ")[0];
  const hello = first ? `Olá, ${first}!` : "Olá!";
  const displayName = quote.clientName || UNNAMED_CLIENT;
  const whatsapp = client?.phone ? whatsAppHref(client.phone, quoteShareText({ name: quote.clientName, code: quote.code, company: quote.companyName, link, revision: quote.revision })) : null;
  const totals = subtotals(quote.lines);
  const showKinds = mixesKinds(quote.lines);
  // Aprovado: o profissional pode mandar a confirmação pelo próprio WhatsApp, com o que já foi pago e o que falta.
  let confirmWhatsapp: string | null = null;
  if (quote.status === "aprovado" && quote.saleId && client?.phone) {
    const rows = await db.select({ paid: charges.paidCents, status: charges.status }).from(charges).where(and(eq(charges.organizationId, org.id), eq(charges.saleId, quote.saleId)));
    const paid = rows.filter((row) => row.status !== "cancelada").reduce((sum, row) => sum + row.paid, 0);
    let laterOn: string | null = null;
    try {
      laterOn = paymentPlan(quote.paymentKind, quote.totalCents, quote.decidedAt?.slice(0, 10) ?? today, quote.serviceStart, quote.serviceEnd).dueLaterOn;
    } catch {}
    confirmWhatsapp = whatsAppHref(client.phone, `${hello} Obrigado por contratar ${quote.companyName}. ${moneyStatement({ totalCents: quote.totalCents, paidCents: paid, laterOn })} Veja o que foi contratado: ${link}`);
  }
  // Faixa de retomada: só para orçamento enviado. As etapas já feitas são as da versão atual.
  let followupLine = "";
  const fState = quote.status === "enviado" ? followupState(quote, today) : null;
  if (fState === "ativa" && quote.followupFrom) {
    const done = (await db.select({ stage: quoteFollowups.stage }).from(quoteFollowups).where(and(eq(quoteFollowups.organizationId, org.id), eq(quoteFollowups.quoteId, quote.id), eq(quoteFollowups.revision, quote.revision)))).map((row) => row.stage);
    const next = nextFollowup(todayIn(org.timezone, new Date(quote.followupFrom)), quote.validUntil, today, done);
    const byEmail = EMAIL_PATTERN.test(quote.contactEmail);
    followupLine = !next ? "Retomada automática: não há novos retornos programados" : byEmail ? `Retomada automática por e-mail: próximo retorno em ${formatDateBR(next.on)} (${next.label})` : `Cliente sem e-mail: o retorno de ${formatDateBR(next.on)} (${next.label}) aparece só na fila de WhatsApp da Início`;
  } else if (fState === "pausada") followupLine = "Retomada pausada";
  else if (fState === "ajuste") followupLine = "Retomada parada: o cliente pediu um ajuste";
  else if (fState === "vencida") followupLine = "Retomada encerrada (validade passou)";
  else if (fState === "sem_retomada") followupLine = "Sem retomada automática neste orçamento";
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
            <Avatar name={displayName} className="h-10 w-10 text-sm" />
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{displayName}</h1>
            <Pill badge={quoteBadge(quote.display)} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {quote.code}{quote.revision > 1 ? ` · versão ${quote.revision}` : ""} · {formatDateBR(quote.quotedOn)} · válido até {formatDateBR(quote.validUntil)}
          </p>
        </div>
      </div>
      {quote.adjustmentAt ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">O cliente pediu um ajuste</p>
          <p className="mt-1 whitespace-pre-wrap">{quote.adjustmentNote}</p>
          <p className="mt-2 text-[13px]">Revise os itens e salve. O link do cliente continua o mesmo e mostra a versão {quote.revision + 1}.</p>
        </div>
      ) : null}
      {quote.status === "recusado" ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-semibold">Recusado: {quote.declineReason ? DECLINE_LABEL[quote.declineReason] : "Motivo não informado"}</p>
          {quote.declineNote ? <p className="mt-1 whitespace-pre-wrap break-words">{quote.declineNote}</p> : null}
        </div>
      ) : null}
      {followupLine ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
          <p className="min-w-0 flex-1 basis-56">{followupLine}</p>
          {fState === "ativa" || fState === "pausada" ? <FollowupToggle quoteId={quote.id} paused={fState === "pausada"} /> : null}
        </div>
      ) : null}
      <QuoteActions quoteId={quote.id} status={quote.display} link={link} whatsapp={whatsapp} />
      {quote.status === "aprovado" && quote.saleId ? (
        <Card className="border-teal-200 bg-teal-50">
          <p className="text-sm font-semibold text-teal-900">Aprovado por {quote.acceptedName}</p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <Link href={`/vendas/${quote.saleId}`} className="text-sm font-semibold text-teal-800 underline">
              Ver a venda e as cobranças
            </Link>
            {confirmWhatsapp ? (
              <a href={confirmWhatsapp} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-teal-800 underline">
                Mandar a confirmação pelo WhatsApp
              </a>
            ) : null}
          </div>
          <p className="mt-1 text-[13px] text-teal-900">
            {EMAIL_PATTERN.test(quote.contactEmail) ? "O cliente recebe por e-mail a confirmação do aceite na hora e, depois, a do pagamento." : "Este cliente não tem e-mail no cadastro, então nenhuma confirmação foi enviada. Cadastre o e-mail no cliente para o envio acontecer, ou mande a confirmação pelo WhatsApp."}
          </p>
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
                  {showKinds ? <p className="text-xs text-slate-400">{LINE_LABEL[line.kind]}</p> : null}
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">{money(line.quantity * line.unitCents)}</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-sm">
          {(Object.keys(totals) as LineKind[]).filter((kind) => showKinds && totals[kind] > 0).map((kind) => (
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
