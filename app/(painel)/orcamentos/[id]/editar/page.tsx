import { and, asc, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { QuoteForm } from "@/components/quote-form";
import { Title } from "@/components/ui";
import { todayIn } from "@/lib/dates";
import { cents, formatBRL } from "@/lib/money";
import { loadQuote } from "@/lib/quotes";
import { catalogItems, clients } from "@/lib/schema";
import { requireSession } from "@/lib/session";

export default async function EditarOrcamentoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, org } = await requireSession();
  const quote = await loadQuote(db, id, todayIn(org.timezone), org.id);
  if (!quote) notFound();
  const reissue = quote.status === "enviado" && quote.adjustmentAt !== null;
  if (quote.status !== "rascunho" && !reissue) redirect(`/orcamentos/${id}`);
  const items = (await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, org.id), eq(catalogItems.active, true))).orderBy(asc(catalogItems.name))).map((item) => ({ id: item.id, name: item.name, description: item.description, priceCents: item.priceCents, kind: item.kind }));
  const people = await db.select({ id: clients.id, name: clients.name, phone: clients.whatsapp }).from(clients).where(eq(clients.organizationId, org.id)).orderBy(asc(clients.name));
  return (
    <div>
      <Title hint={quote.code}>{reissue ? "Revisar orçamento" : "Editar orçamento"}</Title>
      <QuoteForm
        quoteId={id}
        reissue={reissue}
        clients={people}
        catalog={items}
        initial={{
          clientId: quote.clientId ?? "",
          contactLabel: quote.clientId ? "" : quote.clientName,
          contactPhone: quote.contactPhone,
          quotedOn: quote.quotedOn,
          validUntil: quote.validUntil,
          serviceStart: quote.serviceStart,
          serviceEnd: quote.serviceEnd,
          paymentKind: quote.paymentKind,
          notIncluded: quote.notIncluded,
          notes: quote.notes,
          lines: quote.lines.map((line) => ({ key: line.id, catalogItemId: null, description: line.description, includes: line.includes, kind: line.kind, quantity: String(line.quantity), unit: formatBRL(cents(line.unitCents)).replace(/^R\$\s?/, ""), removable: line.removable })),
        }}
      />
    </div>
  );
}
