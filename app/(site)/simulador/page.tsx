import type { Metadata } from "next";
import Link from "next/link";
import { FeeSimulator } from "@/components/withdraw";
import { Card, Table, buttonClass, money } from "@/components/ui";
import { formatDateBR } from "@/lib/dates";
import { ASAAS_FEES, PRICE_TABLE } from "@/lib/fees";
import { formatPercentBp } from "@/lib/money";
import { FEE_REASONS, PUBLIC_CLAIMS } from "@/lib/transparency";

export const metadata: Metadata = {
  title: "Simulador de taxas — quanto você recebe em cada venda",
  description: "Simule sem cadastro: Pix, boleto e cartão com cada taxa separada, líquido, prazo de liberação e custo de antecipação abertos.",
  alternates: { canonical: "/simulador" },
  robots: { index: true, follow: true },
};

const percent = (bp: number) => `${formatPercentBp(bp)}%`;

// Simulador aberto, sem login (spec v2): os mesmos números da tabela de preço versionada que valem
// no checkout e no extrato. Nenhum número digitado à mão aqui.
export default function SimuladorPage() {
  const { marginBp, marginFixedCents, anticipationMarginMonthlyBp } = PRICE_TABLE.platform;
  const rows: [string, string, string, string][] = [
    ["Pix recebido", `${money(ASAAS_FEES.pixCents + marginFixedCents)} por cobrança (${money(ASAAS_FEES.pixCents)} processamento + ${money(marginFixedCents)} plataforma)`, FEE_REASONS.processing + " " + FEE_REASONS.platform, "Disponível após a confirmação do Pix, sujeito a KYC, risco e disputa"],
    ["Boleto pago", `${money(ASAAS_FEES.boletoCents + marginFixedCents)} por boleto (${money(ASAAS_FEES.boletoCents)} processamento + ${money(marginFixedCents)} plataforma)`, FEE_REASONS.processing + " " + FEE_REASONS.platform, `${ASAAS_FEES.boletoSettlementDays} dia útil depois da compensação do pagamento`],
    ...ASAAS_FEES.card.map((tier): [string, string, string, string] => [tier.label, `${money(tier.fixedCents + marginFixedCents)} + ${percent(tier.bp + marginBp)} do valor (processamento ${money(tier.fixedCents)} + ${percent(tier.bp)}; plataforma ${money(marginFixedCents)} + ${percent(marginBp)})`, FEE_REASONS.processing + " " + FEE_REASONS.platform, `${ASAAS_FEES.cardSettlementDays} dias por parcela, ou antecipação opcional com custo separado`]),
    ["Débito", `${money(ASAAS_FEES.debit.fixedCents + PRICE_TABLE.platform.debitMarginFixedCents)} + ${percent(ASAAS_FEES.debit.bp + marginBp)} do valor (processamento ${money(ASAAS_FEES.debit.fixedCents)} + ${percent(ASAAS_FEES.debit.bp)}; plataforma ${money(PRICE_TABLE.platform.debitMarginFixedCents)} + ${percent(marginBp)})`, FEE_REASONS.processing + " " + FEE_REASONS.platform, `${ASAAS_FEES.debit.settlementDays} dia útil depois da compensação do pagamento`],
    ["Venda mínima", money(PRICE_TABLE.platform.minSaleCents), "Para a taxa fixa não consumir a venda nem gerar parcela inviável.", `Parcela mínima de ${money(PRICE_TABLE.platform.minInstallmentCents)}`],
    ["Mínimo mensal", `${money(PRICE_TABLE.platform.monthlyMinimumCents)}, 100% abatível das taxas da plataforma do mês`, FEE_REASONS.monthlyMinimum, `Primeiros ${PRICE_TABLE.platform.monthlyMinimumFreeDays} dias grátis; conta cancelada não recebe mínimo`],
    ["Antecipação do cartão à vista", `${percent(ASAAS_FEES.anticipation.cashMonthlyBp + anticipationMarginMonthlyBp)} ao mês (${percent(ASAAS_FEES.anticipation.cashMonthlyBp)} financeira + ${percent(anticipationMarginMonthlyBp)} da plataforma)`, FEE_REASONS.anticipationFinancial + " " + FEE_REASONS.anticipationPlatform, "Opcional, até 2 dias úteis após aprovação"],
    ["Antecipação do cartão parcelado", `${percent(ASAAS_FEES.anticipation.installmentMonthlyBp + anticipationMarginMonthlyBp)} ao mês por parcela (${percent(ASAAS_FEES.anticipation.installmentMonthlyBp)} financeira + ${percent(anticipationMarginMonthlyBp)} da plataforma)`, FEE_REASONS.anticipationFinancial + " " + FEE_REASONS.anticipationPlatform, "Opcional, até 2 dias úteis após aprovação"],
    ["Saque por Pix", `Sem tarifa da plataforma, a partir de ${money(PRICE_TABLE.platform.withdrawalPixMinCents)}`, FEE_REASONS.withdrawal, "Após saldo disponível e conta aprovada; o Pix costuma cair em minutos"],
  ];
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-5 px-5 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Quanto você recebe em cada venda</h1>
        <p className="text-slate-600">
          Simule sem cadastro e sem falar com vendedor. Cada taxa aparece separada — processamento, plataforma e antecipação — com o líquido e o prazo antes de você vender.
          Tabela de preço versão {PRICE_TABLE.version}, vigente desde {formatDateBR(PRICE_TABLE.effectiveFrom)}.
        </p>
      </div>
      <Card className="space-y-3">
        <FeeSimulator marginBp={marginBp} marginFixedCents={marginFixedCents} anticipationMarginMonthlyBp={anticipationMarginMonthlyBp} />
      </Card>
      <Card className="space-y-3">
        <h2 className="font-bold text-slate-900">Todas as taxas, sem letra pequena</h2>
        <Table label="Tabela de taxas">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-3 py-2 font-semibold">O quê</th><th className="px-3 py-2 font-semibold">Taxa total e composição</th><th className="px-3 py-2 font-semibold">Por que você paga</th><th className="px-3 py-2 font-semibold">Quando e com qual condição</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(([label, fee, why, when]) => (
              <tr key={label}>
                <td className="px-3 py-2 font-medium text-slate-900">{label}</td>
                <td className="px-3 py-2 text-slate-700">{fee}</td>
                <td className="px-3 py-2 text-slate-700">{why}</td>
                <td className="px-3 py-2 text-slate-700">{when}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="text-sm text-slate-500">{FEE_REASONS.monthlyMinimum} Primeiros {PRICE_TABLE.platform.monthlyMinimumFreeDays} dias grátis. {PUBLIC_CLAIMS.noArbitraryHold}</p>
        <Link href="/criar-conta" className={buttonClass}>Criar conta grátis</Link>
      </Card>
    </main>
  );
}
