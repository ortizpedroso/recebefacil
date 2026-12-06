import type { Metadata } from "next";
import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { PayFrame } from "@/components/pay-frame";
import { QuoteAdjust } from "@/components/quote-adjust";
import { QuoteApprove } from "@/components/quote-approve";
import { QuoteDocument } from "@/components/quote-document";
import { buttonClass, money } from "@/components/ui";
import Link from "next/link";
import { formatDateBR, todayIn } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { logoVersion } from "@/lib/logo";
import { requestOrigin } from "@/lib/pay-link";
import { PAYMENT_LABEL, chosenLines, paymentPlan, paymentSentence, totalOf, type PaymentKind } from "@/lib/quote";
import { moneyStatement } from "@/lib/quote-notify";
import { clientHasDocument, loadQuote, quoteOrganization } from "@/lib/quotes";
import { charges, organizations } from "@/lib/schema";
import { isOpen } from "@/lib/status";
import { shareMetadata } from "@/lib/share-metadata";
import { chargeLink, readShortCode } from "@/lib/short-link";

export const dynamic = "force-dynamic";

async function resolve(code: string) {
  const target = readShortCode(code);
  if (target?.kind !== "quote") return null;
  const db = await getDb();
  const organization = await quoteOrganization(db, target.id).catch(() => null);
  if (!organization) return null;
  const quote = await loadQuote(db, target.id, todayIn(organization.timezone));
  if (!quote || quote.status === "rascunho") return null;
  return { db, quote, today: todayIn(organization.timezone) };
}

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  const found = await resolve(code);
  if (!found) return { title: "Orçamento", robots: { index: false, follow: false } };
  const hasLogo = (await logoVersion(found.db, found.quote.organizationId)) !== null;
  const meta = shareMetadata({ company: found.quote.companyName, description: `Orçamento ${found.quote.code} de ${found.quote.companyName}. Veja o que está incluído e aprove.`, code, hasLogo }, await requestOrigin());
  const title = `Orçamento de ${found.quote.companyName}`;
  return { ...meta, title, openGraph: { ...meta.openGraph, title } };
}

export default async function OrcamentoPublicoPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const found = await resolve(code);
  if (!found) notFound();
  const { db, quote, today } = found;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, quote.organizationId));
  const hasLogo = (await logoVersion(db, org.id)) !== null;
  const company = { name: org.tradeName, phone: org.phone, email: org.email };
  const frame = (greeting: string, children: React.ReactNode) => (
    <PayFrame company={company} logoSrc={hasLogo ? `/p/${code}/logo` : null} greeting={greeting} demo={false}>
      {children}
    </PayFrame>
  );
  const dates = (
    <p className="text-sm text-slate-500">
      Orçamento {quote.code}{quote.revision > 1 ? ` (versão ${quote.revision})` : ""} · {formatDateBR(quote.quotedOn)} · válido até {formatDateBR(quote.validUntil)}
      {quote.serviceStart || quote.serviceEnd ? ` · serviço ${quote.serviceStart ? formatDateBR(quote.serviceStart) : ""}${quote.serviceEnd && quote.serviceEnd !== quote.serviceStart ? ` a ${formatDateBR(quote.serviceEnd)}` : ""}` : ""}
    </p>
  );
  const terms = (
    <section className="space-y-1 rounded-xl border border-[#E2E8F0] bg-white p-5 text-sm text-slate-600 shadow-sm">
      <p>
        <strong>Forma de pagamento:</strong> {PAYMENT_LABEL[quote.paymentKind]}
      </p>
      {quote.notIncluded ? (
        <p>
          <strong>Não está incluído:</strong> {quote.notIncluded}
        </p>
      ) : null}
      {quote.notes ? <p>{quote.notes}</p> : null}
    </section>
  );
  const first = quote.clientName.split(" ")[0];
  const greet = (text: string) => (first ? `${first}, ${text}` : text.charAt(0).toUpperCase() + text.slice(1));

  if (quote.status === "aprovado") {
    const kept = quote.lines.filter((line) => line.chosen);
    const saleCharges = quote.saleId ? await db.select().from(charges).where(and(eq(charges.organizationId, org.id), eq(charges.saleId, quote.saleId))).orderBy(asc(charges.dueOn), asc(charges.amountCents)) : [];
    const live = saleCharges.filter((charge) => charge.status !== "cancelada");
    const open = live.find((charge) => isOpen({ status: charge.status, amountCents: charge.amountCents, paidCents: charge.paidCents }));
    const paid = live.reduce((sum, charge) => sum + charge.paidCents, 0);
    let laterOn: string | null = null;
    try {
      laterOn = paymentPlan(quote.paymentKind, quote.totalCents, quote.decidedAt?.slice(0, 10) ?? today, quote.serviceStart, quote.serviceEnd).dueLaterOn;
    } catch {}
    return frame(
      greet(`este orçamento foi aprovado por ${quote.acceptedName}.`),
      <>
        <section className="space-y-2 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">O que foi contratado</h2>
          <ul className="divide-y divide-slate-100">
            {kept.map((line) => (
              <li key={line.id} className="flex justify-between gap-3 py-2 text-sm">
                <span>
                  <span className="block font-semibold text-slate-900">{line.description}</span>
                  {line.includes ? <span className="block text-[13px] text-slate-500">{line.includes}</span> : null}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{money(line.quantity * line.unitCents)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between border-t border-slate-100 pt-2 text-lg font-bold">
            <span>Total</span>
            <span className="tabular-nums">{money(quote.totalCents)}</span>
          </p>
        </section>
        <section className={`rounded-xl border p-4 text-sm font-semibold ${paid >= quote.totalCents ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>{moneyStatement({ totalCents: quote.totalCents, paidCents: paid, laterOn })}</section>
        {terms}
        {open && open.dueOn <= today ? (
          <Link href={chargeLink(await requestOrigin(), open.id)} className={`${buttonClass} w-full`}>
            Pagar agora
          </Link>
        ) : null}
        {(await clientHasDocument(db, quote.id)) ? null : <QuoteDocument code={code} />}
      </>,
    );
  }

  const hello = first ? `Olá, ${first}.` : "Olá.";
  if (quote.display === "ajuste") {
    return frame(
      hello,
      <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900" aria-live="polite">
        <p className="font-semibold">Seu pedido de ajuste foi enviado. Avisamos o profissional.</p>
        <p>{quote.adjustmentNote}</p>
        <p>Quando ele atualizar, este mesmo link mostra a versão nova para você aprovar.</p>
      </section>,
    );
  }
  if (quote.display === "vencido") {
    return frame(
      hello,
      <>
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-center text-sm font-semibold text-slate-600">Este orçamento venceu.</section>
        <QuoteAdjust code={code} expired />
      </>,
    );
  }
  if (quote.display !== "enviado") {
    const message = quote.status === "recusado" ? "Este orçamento foi recusado." : "Este orçamento foi cancelado.";
    return frame(hello, <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-center text-sm font-semibold text-slate-600">{message}</section>);
  }

  // O texto do combinado para cada total possível, calculado aqui para o cliente ver o que muda ao desmarcar um item.
  const sentenceFor: Record<string, string> = {};
  const optional = quote.lines.filter((line) => line.removable);
  const subsets = optional.length <= 6 ? 1 << optional.length : 0;
  for (let mask = 0; mask < subsets; mask++) {
    const ids = [...quote.lines.filter((line) => !line.removable).map((line) => line.id), ...optional.filter((_, index) => mask & (1 << index)).map((line) => line.id)];
    try {
      const total = totalOf(chosenLines(quote.lines, ids));
      sentenceFor[String(total)] = paymentSentence(paymentPlan(quote.paymentKind as PaymentKind, total, today, quote.serviceStart, quote.serviceEnd));
    } catch {}
  }
  return frame(
    greet("confira o orçamento e aprove."),
    <>
      {dates}
      <QuoteApprove code={code} revision={quote.revision} needsContact={quote.clientId === null} phoneHint={quote.contactPhone} lines={quote.lines.map(({ chosen: _chosen, ...line }) => line)} sentenceFor={sentenceFor} />
      {terms}
    </>,
  );
}
