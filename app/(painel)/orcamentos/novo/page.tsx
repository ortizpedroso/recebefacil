import { asc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { QuoteForm } from "@/components/quote-form";
import { Title } from "@/components/ui";
import { loadAccess } from "@/lib/billing";
import { todayIn } from "@/lib/dates";
import { defaultValidUntil } from "@/lib/quote";
import { clients } from "@/lib/schema";
import { requireSession } from "@/lib/session";

export default async function NovoOrcamentoPage() {
  const { db, org } = await requireSession();
  if (!(await loadAccess(db, org)).access.canSell) redirect("/assinatura");
  const today = todayIn(org.timezone);
  const people = await db.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.organizationId, org.id)).orderBy(asc(clients.name));
  return (
    <div>
      <Title hint="Diga o que está incluído e como o cliente paga. Ele aprova pelo link.">Novo orçamento</Title>
      <QuoteForm clients={people} initial={{ clientId: "", contactLabel: "", contactPhone: "", quotedOn: today, validUntil: defaultValidUntil(today), serviceStart: "", serviceEnd: "", paymentKind: "antecipado", notIncluded: "", notes: "", lines: [] }} />
    </div>
  );
}
