import type { Metadata } from "next";
import Link from "next/link";
import { Card, Table, buttonClass, money } from "@/components/ui";
import { formatDateBR } from "@/lib/dates";
import { ASAAS_FEES, PRICE_TABLE } from "@/lib/fees";
import { formatPercentBp } from "@/lib/money";

export const metadata: Metadata = {
  title: "Transparência — taxas, prazos e retenção sem letra pequena",
  description: "Tabela de preço datada, prazo de liberação por meio de pagamento, regra de retenção e como o dinheiro nunca some sem motivo, valor e data.",
  alternates: { canonical: "/transparencia" },
  robots: { index: true, follow: true },
};

const percent = (bp: number) => `${formatPercentBp(bp)}%`;

// Página pública de transparência (spec v2): os mesmos números da tabela versionada do checkout,
// do simulador e do extrato. Nenhum número digitado à mão; tempos reais do piloto entram aqui
// quando existirem, sem inventar média antes de medir.
export default function TransparenciaPage() {
  const { marginBp, marginFixedCents, anticipationMarginMonthlyBp } = PRICE_TABLE.platform;
  const rows: [string, string, string][] = [
    ["Pix recebido", `${money(ASAAS_FEES.pixCents + marginFixedCents)} por cobrança`, "Na hora"],
    ["Boleto pago", `${money(ASAAS_FEES.boletoCents + marginFixedCents)} por boleto`, `${ASAAS_FEES.boletoSettlementDays} dia útil depois do pagamento`],
    ...ASAAS_FEES.card.map((tier): [string, string, string] => [tier.label, `${money(tier.fixedCents + marginFixedCents)} + ${percent(tier.bp + marginBp)} do valor`, `${ASAAS_FEES.cardSettlementDays} dias por parcela, ou antecipado`]),
    ["Débito", `${money(ASAAS_FEES.debit.fixedCents + PRICE_TABLE.platform.debitMarginFixedCents)} + ${percent(ASAAS_FEES.debit.bp + marginBp)} do valor`, `${ASAAS_FEES.debit.settlementDays} dia útil depois do pagamento`],
    ["Venda mínima", money(PRICE_TABLE.platform.minSaleCents), `Parcela mínima de ${money(PRICE_TABLE.platform.minInstallmentCents)}`],
    ["Mínimo mensal", `${money(PRICE_TABLE.platform.monthlyMinimumCents)}, 100% abatível das taxas do mês`, `Primeiros ${PRICE_TABLE.platform.monthlyMinimumFreeDays} dias grátis`],
    ["Antecipação do cartão à vista", `${percent(ASAAS_FEES.anticipation.cashMonthlyBp + anticipationMarginMonthlyBp)} ao mês, discriminada no extrato`, "Opcional, até 2 dias úteis"],
    ["Antecipação do cartão parcelado", `${percent(ASAAS_FEES.anticipation.installmentMonthlyBp + anticipationMarginMonthlyBp)} ao mês por parcela, discriminada no extrato`, "Opcional, até 2 dias úteis"],
    ["Saque por Pix", `Grátis, a partir de ${money(PRICE_TABLE.platform.withdrawalPixMinCents)}`, "Em minutos"],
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
            <tr><th className="px-3 py-2 font-semibold">O quê</th><th className="px-3 py-2 font-semibold">Taxa total</th><th className="px-3 py-2 font-semibold">Quando fica disponível</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(([label, fee, when]) => (
              <tr key={label}>
                <td className="px-3 py-2 font-medium text-slate-900">{label}</td>
                <td className="px-3 py-2 text-slate-700">{fee}</td>
                <td className="px-3 py-2 text-slate-700">{when}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="text-sm text-slate-500">Mínimo mensal de {money(PRICE_TABLE.platform.monthlyMinimumCents)}, 100% abatível das taxas do mês, com os primeiros {PRICE_TABLE.platform.monthlyMinimumFreeDays} dias grátis.</p>
        <Link href="/simulador" className={buttonClass}>Simular uma venda</Link>
      </Card>
      <Card className="space-y-2">
        <h2 className="font-bold text-slate-900">Seu dinheiro nunca some sem motivo, valor e data</h2>
        <ul className="list-disc space-y-1 pl-5 text-slate-700">
          <li>Lojista estabelecido: <strong>retenção zero</strong>. Sem reserva padrão, sem reserva escondida.</li>
          <li>Conta nova pode ter retenção declarada de 10% do cartão por até 30 dias — sempre com valor, motivo, regra e data de liberação por venda, expirando sozinha.</li>
          <li>Estorno é dívida do lojista, visível no painel, abatida das próximas vendas. O fundo de garantia sai da nossa margem, não do seu saldo.</li>
          <li>Saldo que não está em disputa nunca fica preso por causa de uma venda disputada.</li>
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
