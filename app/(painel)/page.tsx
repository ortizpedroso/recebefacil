import Link from "next/link";
import { Check } from "lucide-react";
import { count, eq } from "drizzle-orm";
import { ReceivableList } from "@/components/receivable-row";
import { Card, Empty, money, Title, buttonClass } from "@/components/ui";
import { formatDateBR, todayIn } from "@/lib/dates";
import { allDone, onboardingSteps } from "@/lib/onboarding";
import { rowContext } from "@/lib/pay-link";
import { linkPayable } from "@/lib/pay-page";
import { homeKpis, listReceivables } from "@/lib/receivables";
import { listFinancialEntries } from "@/lib/financial-ledger";
import { panelSummary } from "@/lib/financial-panel";
import { catalogItems, sales } from "@/lib/schema";
import { requireSession } from "@/lib/session";
import { canMember } from "@/lib/access";
import { reminderQueue } from "@/lib/reminder";
import { ReminderQueue } from "@/components/reminder-queue";
import { QuoteFollowupQueue } from "@/components/quote-followup-queue";
import { quoteFollowupQueue } from "@/lib/quote-followup";
import { DEFAULT_COMPANY_NAME } from "@/lib/onboarding";

const plural = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;

export default async function InicioPage() {
  const session = await requireSession();
  const { db, org } = session;
  const today = todayIn(org.timezone);
  const settings = { lateFineBp: org.lateFineBp, lateInterestMonthlyBp: org.lateInterestMonthlyBp };
  const [context, kpis, late, week, [products], [salesCount], payable] = await Promise.all([
    rowContext(session),
    homeKpis(db, org.id, today),
    listReceivables(db, org.id, today, settings, { bucket: "atrasadas", limit: 5 }),
    listReceivables(db, org.id, today, settings, { bucket: "semana", limit: 8 }),
    db.select({ total: count() }).from(catalogItems).where(eq(catalogItems.organizationId, org.id)),
    db.select({ total: count() }).from(sales).where(eq(sales.organizationId, org.id)),
    linkPayable(db, org),
  ]);
  const panel = panelSummary(await listFinancialEntries(db, org.id, 500), today);
  const canContact = canMember(session, "cobrancas.contatar");
  const canSellQuotes = canMember(session, "vendas.criar");
  const [queue, followups] = await Promise.all([canContact ? reminderQueue(db, org, today, context.origin) : [], canSellQuotes ? quoteFollowupQueue(db, org, today, context.origin) : []]);
  const steps = onboardingSteps({ tradeName: org.tradeName, payable, products: Number(products?.total ?? 0), sales: Number(salesCount?.total ?? 0) });
  const month = kpis.monthLabel;
  const cards = [
    { href: "/receber?filtro=mes", label: `A receber em ${month}`, value: money(kpis.toReceive.cents), note: `${plural(kpis.toReceive.count, "pagamento previsto", "pagamentos previstos")}`, tone: "" },
    { href: "/receber?filtro=recebidas", label: `Recebido em ${month}`, value: money(kpis.received.cents), note: `${plural(kpis.received.count, "recebimento", "recebimentos")} no mês`, tone: "" },
    { href: "/receber?filtro=atrasadas", label: "Atrasado", value: money(kpis.late.cents), note: `${plural(kpis.late.count, "pagamento", "pagamentos")} de ${plural(kpis.late.clients, "cliente", "clientes")}`, tone: kpis.late.cents > 0 ? "text-rose-700" : "" },
  ];
  return (
    <div className="space-y-5">
      <Title hint={`${month.charAt(0).toUpperCase()}${month.slice(1)} de ${today.slice(0, 4)} · hoje é ${formatDateBR(today)}`} action={<span className="hidden md:inline-flex"><Link href="/vendas/nova" className={buttonClass}>+ Cobrar</Link></span>}>
        Olá, {org.tradeName === DEFAULT_COMPANY_NAME ? session.userName.split(" ")[0] : org.tradeName}
      </Title>

      {allDone(steps) ? null : (
        <Card className="space-y-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-bold text-slate-900">Primeiros passos</h2>
            <span className="text-sm text-slate-500">{steps.filter((step) => step.done).length} de {steps.length}</span>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {payable ? null : (
              <li className="sm:col-span-2">
                <Link href="/recebimentos" className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm hover:bg-amber-100">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 rounded-full border-2 border-amber-500" />
                  <span>
                    <span className="block font-semibold text-slate-900">{steps.find((step) => step.key === "recebimentos")?.label}</span>
                    <span className="block text-amber-800">Sem isso, o cliente abre o link e não tem como pagar.</span>
                  </span>
                </Link>
              </li>
            )}
            {steps.filter((step) => payable || step.key !== "recebimentos").map((step) => (
              <li key={step.key}>
                <Link href={step.href} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${step.done ? "border-teal-700 bg-teal-700 text-white" : "border-slate-300"}`}>{step.done ? <Check className="h-3 w-3" strokeWidth={3} /> : null}</span>
                  <span className={step.done ? "text-slate-500 line-through" : "font-medium text-slate-900"}>{step.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ReminderQueue items={queue.map(({ chargeId, clientName, whatsapp, stage, label, message }) => ({ chargeId, clientName, whatsapp, stage, label, message }))} />

      <QuoteFollowupQueue items={followups.map(({ quoteId, code, clientName, whatsapp, stage, label, message, totalCents }) => ({ quoteId, code, clientName, whatsapp, stage, label, message, totalCents }))} />

      <div className="grid gap-3 sm:grid-cols-3" aria-label="Seu dinheiro">
        {[
          { label: "Você tem", value: panel.availableNowCents, note: "Líquido já liberado" },
          { label: "Vai receber", value: panel.futureCents, note: "Líquido com data certa" },
          { label: "Ganhou este mês", value: panel.earnedThisMonthCents, note: "Líquido do mês" },
        ].map((card) => (
          <Link key={card.label} href="/financeiro" className="flex flex-col gap-1 rounded-xl border border-[#0A5C44]/30 bg-[#F4FBF7] p-4 shadow-sm hover:border-[#0A5C44]">
            <span className="text-sm font-medium text-slate-600">{card.label}</span>
            <strong className="text-2xl font-bold tabular-nums text-[#0A5C44] sm:text-[26px]">{money(card.value)}</strong>
            <span className="text-[13px] text-slate-500">{card.note} · ver extrato e previsão</span>
          </Link>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {cards.map((card) => (
          <Link key={card.href} href={card.href} className="flex flex-col gap-1 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-sm hover:border-slate-300">
            <span className="text-sm font-medium text-slate-500">{card.label}</span>
            <strong className={`text-2xl font-bold tabular-nums sm:text-[26px] ${card.tone}`}>{card.value}</strong>
            <span className="text-[13px] text-slate-500">{card.note}</span>
          </Link>
        ))}
      </div>

      <section>
        <div className="mb-2.5 flex items-baseline justify-between gap-3">
          <h2 className="text-[17px] font-bold text-slate-900">Precisa de atenção</h2>
          {kpis.late.count > late.length ? (
            <Link href="/receber?filtro=atrasadas" className="-my-3 inline-block py-3 text-sm font-semibold text-teal-700">
              Ver todos os {kpis.late.count}
            </Link>
          ) : null}
        </div>
        <ReceivableList rows={late} context={context} empty={<Empty>Ninguém está atrasado. Bom trabalho.</Empty>} />
      </section>

      <section>
        <div className="mb-2.5 flex items-baseline justify-between gap-3">
          <h2 className="text-[17px] font-bold text-slate-900">Vence nos próximos 7 dias</h2>
          <Link href="/receber?filtro=mes" className="-my-3 inline-block py-3 text-sm font-semibold text-teal-700">
            Ver o mês
          </Link>
        </div>
        <ReceivableList rows={week} context={context} empty={<Empty>Nada vence nos próximos 7 dias.</Empty>} />
      </section>
    </div>
  );
}
