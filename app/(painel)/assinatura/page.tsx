import Link from "next/link";
import { count, desc, eq } from "drizzle-orm";
import { cancelPlanAction } from "@/app/actions";
import { ConfirmAction } from "@/components/confirm-action";
import { PlanCards } from "@/components/plan-cards";
import { PlanCheckout, PlanPay, type CheckoutMode } from "@/components/plan-checkout";
import { PromoBanner } from "@/components/promo-banner";
import { buttonClass, Card, dangerButtonClass, money, Title } from "@/components/ui";
import { canMember } from "@/lib/access";
import { isAsaasUrl } from "@/lib/asaas";
import { isPlan, loadAccess, PLAN_LABEL, planPriceCents, type Access, type PlanCode, type SubscriptionRow } from "@/lib/billing";
import { formatDateBR, todayIn } from "@/lib/dates";
import { documentKind } from "@/lib/documents";
import { marginLabel } from "@/lib/fees";
import { logWarning } from "@/lib/log";
import { loadPlatformSettings, platformReady } from "@/lib/platform-settings";
import { discountedCents } from "@/lib/offer";
import { activeCourtesy, offerFor } from "@/lib/promotions";
import { homeKpis } from "@/lib/receivables";
import { clients, platformInvoices, sales, type InvoiceStatus } from "@/lib/schema";
import { requireSession } from "@/lib/session";
import { syncSubscription } from "@/lib/subscription";

export const dynamic = "force-dynamic";

const INVOICE_LABEL: Record<InvoiceStatus, string> = { aberta: "Em aberto", vencida: "Vencida", paga: "Paga", estornada: "Estornada", cancelada: "Cancelada" };
const INVOICE_TONE: Record<InvoiceStatus, string> = {
  aberta: "bg-amber-50 text-amber-700",
  vencida: "bg-rose-50 text-rose-700",
  paga: "bg-emerald-50 text-emerald-700",
  estornada: "bg-slate-100 text-slate-600",
  cancelada: "bg-slate-100 text-slate-600",
};

function daysText(days: number) {
  if (days === 0) return "termina hoje";
  return days === 1 ? "falta 1 dia" : `faltam ${days} dias`;
}

function situationOf(subscription: SubscriptionRow, access: Access, courtesyEndsOn: string | null): { title: string; text: string } {
  const label = PLAN_LABEL[subscription.planCode];
  const until = formatDateBR(subscription.periodEndsOn > subscription.trialEndsOn ? subscription.periodEndsOn : subscription.trialEndsOn);
  switch (access.state) {
    case "teste":
      return { title: "Teste grátis", text: `${daysText(access.daysLeft ?? 0).replace(/^./, (letter) => letter.toUpperCase())} (até ${formatDateBR(subscription.trialEndsOn)}). Escolha um plano para continuar criando vendas depois disso.` };
    case "expirada":
      return { title: "Teste grátis encerrado", text: "Seus dados estão guardados. Você ainda vê tudo e dá baixa nos pagamentos, mas para criar novas vendas escolha um plano." };
    case "ativa":
      return { title: `Plano ${label} ativo`, text: `Próximo vencimento em ${formatDateBR(subscription.periodEndsOn)}.` };
    case "aguardando":
      return { title: `Plano ${label}: falta pagar a primeira mensalidade`, text: "Assim que o pagamento for confirmado, o plano fica ativo." };
    case "inadimplente":
      return { title: `Plano ${label}: mensalidade em atraso`, text: access.canSell ? `Pague até ${until} para continuar criando vendas.` : "Enquanto não pagar, novas vendas e cobranças ficam pausadas. Você continua vendo tudo e dando baixa." };
    case "cortesia":
      return { title: "Cortesia da plataforma", text: `Você usa tudo sem pagar nada${courtesyEndsOn ? ` até ${formatDateBR(courtesyEndsOn)}` : ""}: sem mensalidade e sem margem nos pagamentos.` };
    case "cancelada":
      return { title: "Plano cancelado", text: access.canSell ? `Você pode usar até ${until}. Depois disso, para criar novas vendas é preciso contratar de novo.` : "Para criar novas vendas, contrate um plano de novo." };
  }
}

// Decisão do dono: quem está decidindo vê sempre o Integrado como indicado.
const RECOMMENDED: { plan: PlanCode; reason: string } = { plan: "integrado", reason: "o cliente paga pelo link e a baixa sai sozinha, sem você conferir pagamento por pagamento" };

export default async function AssinaturaPage({ searchParams }: { searchParams: Promise<{ plano?: string }> }) {
  const session = await requireSession();
  const { db, org } = session;
  const { plano } = await searchParams;
  const settings = await loadPlatformSettings(db);
  let { subscription, access } = await loadAccess(db, org);
  if (subscription && (subscription.status === "aguardando_pagamento" || subscription.status === "inadimplente") && subscription.asaasSubscriptionId) {
    try {
      if (await syncSubscription(db, org.id)) ({ subscription, access } = await loadAccess(db, org));
    } catch (error) {
      logWarning("assinatura.conferir", error);
    }
  }
  const invoices = subscription ? await db.select().from(platformInvoices).where(eq(platformInvoices.subscriptionId, subscription.id)).orderBy(desc(platformInvoices.dueOn)).limit(24) : [];
  const courtesy = access.state === "cortesia" ? await activeCourtesy(db, org.id, todayIn(org.timezone)) : null;
  const payable = invoices.find((invoice) => invoice.status === "vencida" || invoice.status === "aberta");
  const live = Boolean(subscription?.asaasSubscriptionId) && subscription?.status !== "cancelada" && subscription?.status !== "teste";
  const paying = subscription?.status === "aguardando_pagamento" || subscription?.status === "inadimplente";
  const chosen: PlanCode | null = plano && isPlan(plano) ? plano : null;
  const mayManage = canMember(session, "assinatura.gerir");
  const ready = platformReady(settings);
  const deciding = Boolean(subscription) && !live && !courtesy;
  const offer = subscription && deciding ? await offerFor(db, org.id, subscription, todayIn(org.timezone)) : null;
  const situation = subscription ? situationOf(subscription, access, courtesy?.endsOn ?? null) : null;
  const recommendation = deciding ? RECOMMENDED : null;
  const [progress, [clientTotal], [saleTotal]] = deciding
    ? await Promise.all([
        homeKpis(db, org.id, todayIn(org.timezone)),
        db.select({ total: count() }).from(clients).where(eq(clients.organizationId, org.id)),
        db.select({ total: count() }).from(sales).where(eq(sales.organizationId, org.id)),
      ])
    : [null, [], []];
  const clientCount = Number(clientTotal?.total ?? 0);
  const saleCount = Number(saleTotal?.total ?? 0);
  const ctaLabel = (code: PlanCode) => {
    const label = PLAN_LABEL[code];
    if (live) return subscription?.planCode === code ? "Continuar para o pagamento" : `Trocar para o ${label}`;
    return access.state === "teste" ? `Continuar com o ${label}` : `Assinar o ${label}`;
  };

  const modeFor = (code: PlanCode): CheckoutMode => {
    if (!live) return "new";
    return subscription?.planCode === code ? "resume" : "change";
  };

  return (
    <div className="space-y-4">
      <Title hint="O plano e a mensalidade do RecebeFácil. Não tem relação com as cobranças dos seus clientes.">Plano</Title>

      {subscription ? (
        <Card className="space-y-3">
          <div>
            <p className="font-semibold text-slate-900">{situation?.title}</p>
            <p className="mt-0.5 text-sm text-slate-600">{situation?.text}</p>
          </div>
          {payable && paying && mayManage && !chosen ? <PlanPay amountCents={payable.amountCents} /> : null}
        </Card>
      ) : (
        <Card>
          <p className="font-semibold text-slate-900">Demonstração</p>
          <p className="mt-0.5 text-sm text-slate-600">A demonstração não tem plano. Crie sua conta para testar grátis e depois contratar.</p>
        </Card>
      )}

      {progress && (clientCount > 0 || saleCount > 0) ? (
        <Card className="space-y-3">
          <p className="font-semibold text-slate-900">O que você já fez no RecebeFácil</p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Clientes", value: String(clientCount) },
              { label: "Vendas", value: String(saleCount) },
              { label: `Recebido em ${progress.monthLabel}`, value: money(progress.received.cents) },
              { label: "Atrasado para cobrar", value: money(progress.late.cents) },
            ].map((item) => (
              <div key={item.label} className="rounded-xl bg-slate-50 px-3 py-2.5">
                <dt className="text-xs text-slate-500">{item.label}</dt>
                <dd className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{item.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-slate-600">
            {access.state === "teste" ? "Depois do teste, você continua vendo tudo isso, mas não cria novas cobranças." : "Está tudo guardado. Escolha um plano para continuar criando cobranças."}
            {recommendation ? ` Indicamos o plano ${PLAN_LABEL[recommendation.plan]}, porque ${recommendation.reason}.` : ""}
          </p>
        </Card>
      ) : null}

      {offer ? (
        <div className="overflow-hidden rounded-2xl">
          <PromoBanner offer={offer} />
        </div>
      ) : null}

      {courtesy ? null : (
        <PlanCards
          prices={settings}
          offer={offer}
          current={live ? subscription?.planCode : null}
          recommended={recommendation?.plan ?? null}
          cta={(code) => {
            if (!subscription)
              return (
                <Link href={`/criar-conta?plano=${code}`} className={`${buttonClass} w-full`}>
                  Começar grátis
                </Link>
              );
            if (live && subscription.planCode === code && !paying) return <span className="block rounded-lg bg-slate-100 px-4 py-2 text-center text-sm font-semibold text-slate-500">Seu plano atual</span>;
            return (
              <div className="space-y-2">
                <Link href={`/assinatura?plano=${code}#confirmar`} className={`${buttonClass} w-full`}>
                  {ctaLabel(code)}
                </Link>
                {live ? null : <p className="text-center text-xs text-slate-500">Sem fidelidade. Cancele quando quiser. Seus dados ficam guardados.</p>}
              </div>
            );
          }}
        />
      )}

      {subscription && chosen && !courtesy ? (
        <Card className="scroll-mt-20 space-y-3">
          <div id="confirmar">
            <h2 className="font-bold text-slate-900">Plano {PLAN_LABEL[chosen]}</h2>
            <p className="text-sm text-slate-600">
              {offer && !live
                ? `${money(discountedCents(planPriceCents(settings, chosen), offer.percentOff))} por mês ${offer.months === 1 ? "na 1ª mensalidade" : `nas ${offer.months} primeiras mensalidades`}, depois ${money(planPriceCents(settings, chosen))} por mês`
                : `${money(planPriceCents(settings, chosen))} por mês`}
              {chosen === "integrado" ? `, mais a margem da plataforma por pagamento recebido (${marginLabel(settings)})` : ""}.
            </p>
          </div>
          {!mayManage ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Só quem gerencia a assinatura pode contratar. Peça para o administrador da empresa.</p>
          ) : !ready ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Pagamento da assinatura ainda indisponível. Fale com o suporte.</p>
          ) : live && subscription.planCode === chosen && !paying ? (
            <p className="text-sm text-slate-600">Você já está neste plano.</p>
          ) : (
            <PlanCheckout key={chosen} plan={chosen} mode={modeFor(chosen)} needsDocument={!documentKind(org.document)} />
          )}
        </Card>
      ) : null}

      {live && mayManage && !courtesy ? (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">Quer parar de pagar? Você continua usando até o fim do período que já pagou.</p>
          <ConfirmAction
            label="Cancelar assinatura"
            confirmLabel="Cancelar assinatura"
            message={`Você segue usando até ${formatDateBR(subscription?.periodEndsOn ?? "")}. Depois disso não é cobrado mais nada, e para criar novas vendas será preciso contratar de novo.`}
            action={cancelPlanAction}
            className={dangerButtonClass}
            danger
          />
        </Card>
      ) : null}

      {subscription ? (
        <Card>
          <p className="mb-2 font-semibold text-slate-900">Mensalidades</p>
          {invoices.length === 0 ? <p className="text-sm text-slate-500">Nenhuma mensalidade ainda. O teste grátis não gera cobrança.</p> : null}
          <ul className="divide-y divide-slate-100">
            {invoices.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span className="flex flex-wrap items-center gap-3">
                  <span className="tabular-nums text-slate-700">{formatDateBR(invoice.dueOn)}</span>
                  <span className="font-semibold tabular-nums text-slate-900">{money(invoice.amountCents)}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${INVOICE_TONE[invoice.status]}`}>{INVOICE_LABEL[invoice.status]}</span>
                </span>
                {invoice.invoiceUrl && isAsaasUrl(invoice.invoiceUrl) ? (
                  <a href={invoice.invoiceUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-teal-700 hover:underline">
                    Ver fatura
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <p className="text-sm text-slate-500">
        <Link href="/planos" className="font-semibold text-teal-700 hover:underline">
          Veja tudo o que o RecebeFácil faz e as perguntas frequentes
        </Link>
      </p>
    </div>
  );
}
