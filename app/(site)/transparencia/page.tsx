import type { Metadata } from "next";
import Link from "next/link";
import { Card, Table, buttonClass, money } from "@/components/ui";
import { formatDateBR } from "@/lib/dates";
import { ASAAS_FEES, PRICE_TABLE } from "@/lib/fees";
import { formatPercentBp } from "@/lib/money";
import { FEE_REASONS, PUBLIC_CLAIMS } from "@/lib/transparency";

export const metadata: Metadata = {
  title: "Transparência — taxas, prazos e retenção sem letra pequena",
  description: "Tabela de preço datada, composição e motivo de cada taxa, prazo e condições de liberação, retenção declarada e regras de risco.",
  alternates: { canonical: "/transparencia" },
  robots: { index: true, follow: true },
};

const percent = (bp: number) => `${formatPercentBp(bp)}%`;

// Página pública de transparência (spec v2): os mesmos números da tabela versionada do checkout,
// do simulador e do extrato. Nenhum número digitado à mão; tempos reais do piloto entram aqui
// quando existirem, sem inventar média antes de medir.
export default function TransparenciaPage() {
  const { marginBp, marginFixedCents, anticipationMarginMonthlyBp } = PRICE_TABLE.platform;
  const rows: [string, string, string, string][] = [
    ["Pix recebido", `${money(ASAAS_FEES.pixCents + marginFixedCents)} por cobrança (${money(ASAAS_FEES.pixCents)} processamento + ${money(marginFixedCents)} plataforma)`, FEE_REASONS.processing + " " + FEE_REASONS.platform, "Disponível após a confirmação do Pix, sujeito a KYC, risco e disputa"],
    ["Boleto pago", `${money(ASAAS_FEES.boletoCents + marginFixedCents)} por boleto (${money(ASAAS_FEES.boletoCents)} processamento + ${money(marginFixedCents)} plataforma)`, FEE_REASONS.processing + " " + FEE_REASONS.platform, `${ASAAS_FEES.boletoSettlementDays} dia útil depois da compensação do pagamento`],
    ...ASAAS_FEES.card.map((tier): [string, string, string, string] => [tier.label, `${money(tier.fixedCents + marginFixedCents)} + ${percent(tier.bp + marginBp)} do valor (processamento ${money(tier.fixedCents)} + ${percent(tier.bp)}; plataforma ${money(marginFixedCents)} + ${percent(marginBp)})`, FEE_REASONS.processing + " " + FEE_REASONS.platform, `${ASAAS_FEES.cardSettlementDays} dias por parcela, ou antecipação opcional com custo separado`]),
    ["Débito", `${money(ASAAS_FEES.debit.fixedCents + PRICE_TABLE.platform.debitMarginFixedCents)} + ${percent(ASAAS_FEES.debit.bp + marginBp)} do valor (processamento ${money(ASAAS_FEES.debit.fixedCents)} + ${percent(ASAAS_FEES.debit.bp)}; plataforma ${money(PRICE_TABLE.platform.debitMarginFixedCents)} + ${percent(marginBp)})`, FEE_REASONS.processing + " " + FEE_REASONS.platform, `${ASAAS_FEES.debit.settlementDays} dia útil depois da compensação do pagamento`],
    ["Venda mínima", money(PRICE_TABLE.platform.minSaleCents), "Para a taxa fixa não consumir a venda nem gerar parcela inviável.", `Parcela mínima de ${money(PRICE_TABLE.platform.minInstallmentCents)}`],
    ["Mínimo mensal", `${money(PRICE_TABLE.platform.monthlyMinimumCents)}, 100% abatível das taxas da plataforma do mês`, FEE_REASONS.monthlyMinimum, `Primeiros ${PRICE_TABLE.platform.monthlyMinimumFreeDays} dias grátis; conta cancelada não recebe mínimo`],
    ["Antecipação do cartão à vista", `${percent(ASAAS_FEES.anticipation.cashMonthlyBp + anticipationMarginMonthlyBp)} ao mês, discriminada no extrato`, FEE_REASONS.anticipationFinancial + " " + FEE_REASONS.anticipationPlatform, "Opcional, até 2 dias úteis após aprovação"],
    ["Antecipação do cartão parcelado", `${percent(ASAAS_FEES.anticipation.installmentMonthlyBp + anticipationMarginMonthlyBp)} ao mês por parcela, discriminada no extrato`, FEE_REASONS.anticipationFinancial + " " + FEE_REASONS.anticipationPlatform, "Opcional, até 2 dias úteis após aprovação"],
    ["Saque por Pix", `Sem tarifa da plataforma, a partir de ${money(PRICE_TABLE.platform.withdrawalPixMinCents)}`, FEE_REASONS.withdrawal, "Após saldo disponível e conta aprovada; o Pix costuma cair em minutos"],
  ];
  return (
    <main className="mx-auto w-full max-w-4xl flex-1 space-y-5 px-5 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Transparência, com data</h1>
        <p className="text-slate-600">
          Tabela de preço versão {PRICE_TABLE.version}, vigente desde {formatDateBR(PRICE_TABLE.effectiveFrom)}.
          É a mesma tabela que vale no checkout, no simulador e no seu extrato — se mudar, muda a versão e a data aqui,
          e venda já feita nunca muda de preço depois.
        </p>
      </div>
      <Card className="space-y-3">
        <h2 className="font-bold text-slate-900">Taxas e prazos</h2>
        <Table label="Taxas e prazos de liberação">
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
        <p className="text-sm text-slate-500">{PUBLIC_CLAIMS.openFees} {PUBLIC_CLAIMS.processor} {PUBLIC_CLAIMS.descriptor}</p>
        <Link href="/simulador" className={buttonClass}>Simular uma venda</Link>
      </Card>
      <Card className="space-y-2">
        <h2 className="font-bold text-slate-900">Sem travas arbitrárias: motivo, valor, regra e data</h2>
        <ul className="list-disc space-y-1 pl-5 text-slate-700">
          <li>Lojista estabelecido: <strong>retenção padrão zero</strong>, sem reserva escondida. Exceção só com motivo concreto registrado, como fraude, pico de chargeback, ordem de autoridade ou dívida de estorno.</li>
          <li>Conta nova pode ter retenção declarada de 10% do cartão por até 30 dias — sempre com valor, motivo, regra e data de liberação por venda, expirando sozinha.</li>
          <li>{FEE_REASONS.chargeback} O fundo de garantia sai da nossa margem, não do saldo do lojista estabelecido, e é reserva da plataforma.</li>
          <li>{FEE_REASONS.kyc} {FEE_REASONS.settlement}</li>
        </ul>
      </Card>
      <Card className="space-y-2">
        <h2 className="font-bold text-slate-900">Tempos reais</h2>
        <p className="text-slate-700">
          Estamos em piloto com lojistas revisados manualmente. Quando houver volume suficiente para medir sem enganar,
          publicamos aqui os tempos reais de liberação e de primeira resposta do suporte — número pequeno e verdadeiro,
          não média inventada.
        </p>
      </Card>
    </main>
  );
}
