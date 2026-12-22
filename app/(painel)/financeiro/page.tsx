import Link from "next/link";
import { FeeSimulator } from "@/components/withdraw";
import { Card, Empty, Table, Title, buttonClass, money, secondaryButtonClass } from "@/components/ui";
import { formatDateBR, todayIn } from "@/lib/dates";
import { PRICE_TABLE } from "@/lib/fees";
import { listFinancialEntries } from "@/lib/financial-ledger";
import { monthlyMinimumState, panelSummary, statementLines } from "@/lib/financial-panel";
import { loadPlatformSettings } from "@/lib/platform-settings";
import { activeCourtesy } from "@/lib/promotions";
import { requireSession } from "@/lib/session";
import { assessRisk, RISK_RULES } from "@/lib/risk";
import { DefenseButton } from "@/components/defense-button";

export const dynamic = "force-dynamic";

// Tela única do dinheiro (spec v2): você tem, vai receber e ganhou este mês, previsão por data,
// extrato linha a linha e os caminhos de sacar/antecipar/simular sem três nomes para o mesmo dinheiro.
export default async function FinanceiroPage() {
  const session = await requireSession();
  const { db, org } = session;
  const today = todayIn(org.timezone);
  const risk = await assessRisk(db, org, today);
  const [entries, settings, courtesy] = await Promise.all([
    listFinancialEntries(db, org.id, 500),
    loadPlatformSettings(db),
    activeCourtesy(db, org.id, today).then(Boolean),
  ]);
  const summary = panelSummary(entries, today);
  const monthlyMinimum = monthlyMinimumState(entries, org.createdAt, today);
  const lines = statementLines(entries, today).slice(0, 100);
  const marginBp = courtesy ? 0 : settings.marginBp;
  const marginFixedCents = courtesy ? 0 : settings.marginFixedCents;
  const anticipationMarginBp = courtesy ? 0 : PRICE_TABLE.platform.anticipationMarginMonthlyBp;
  const big = [
    { label: "Você tem", value: summary.availableNowCents, note: "Líquido já liberado, pronto para sacar" },
    { label: "Vai receber", value: summary.futureCents, note: "Líquido com data certa para cair" },
    { label: "Ganhou este mês", value: summary.earnedThisMonthCents, note: "Líquido dos recebimentos do mês" },
  ];
  return (
    <div className="space-y-5">
      <Title hint="Quanto você tem, quando cai e quanto ganhou — sem precisar falar com o suporte." action={<Link href="/saque" className={buttonClass}>Sacar por Pix</Link>}>
        Financeiro
      </Title>

      <div className="grid gap-3 sm:grid-cols-3">
        {big.map((card) => (
          <div key={card.label} className="flex flex-col gap-1 rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-sm">
            <span className="text-sm font-medium text-slate-500">{card.label}</span>
            <strong className="text-2xl font-bold tabular-nums text-slate-900 sm:text-[26px]">{money(card.value)}</strong>
            <span className="text-[13px] text-slate-500">{card.note}</span>
          </div>
        ))}
      </div>

      <Card className="space-y-2">
        <h2 className="font-bold text-slate-900">Mínimo mensal abatível</h2>
        <p className="text-sm text-slate-600">
          {monthlyMinimum.inFreePeriod
            ? `Você está nos primeiros ${PRICE_TABLE.platform.monthlyMinimumFreeDays} dias grátis, até ${formatDateBR(monthlyMinimum.freeUntilOn)}.`
            : `Mínimo de ${money(monthlyMinimum.minimumCents)} neste mês. Taxas da plataforma já abatidas: ${money(monthlyMinimum.platformFeesThisMonthCents)}. ${monthlyMinimum.remainingCents > 0 ? `Faltam ${money(monthlyMinimum.remainingCents)} em taxas para zerar o mínimo.` : "Mínimo já coberto pelas suas vendas."}`}
        </p>
        <p className="text-[13px] text-slate-500">Quem vende o suficiente não paga nada a mais: o mínimo só completa a diferença.</p>
      </Card>

      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">A receber, por data</h2>
          <p className="text-sm text-slate-500">Cada valor já é o líquido, depois de todas as taxas. A data é a de liberação de cada recebimento.</p>
        </div>
        {summary.byDate.length === 0 ? (
          <Empty>Nada a liberar nos próximos dias. Venda no Pix cai na hora e entra direto em “Você tem”.</Empty>
        ) : (
          <Table label="A receber por data">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-3 py-2 font-semibold">Libera em</th><th className="px-3 py-2 text-right font-semibold">Líquido</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.byDate.map((row) => (
                <tr key={row.availableOn}>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{formatDateBR(row.availableOn)}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-900">{money(row.netCents)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <div className="grid gap-2 sm:grid-cols-4">
          {summary.forecast.map((row) => (
            <div key={row.days} className="rounded-lg bg-slate-50 px-3 py-2">
              <p className="text-[13px] font-medium text-slate-500">Em até {row.days} dias</p>
              <p className="font-bold tabular-nums text-slate-900">{money(row.cumulativeCents)}</p>
              <p className="text-[13px] tabular-nums text-slate-500">+ {money(row.incomingCents)} até {formatDateBR(row.untilOn)}</p>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/saque" className={buttonClass}>Sacar</Link>
          <a href="#antecipar" className={secondaryButtonClass}>Antecipar / simular</a>
        </div>
      </Card>

      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">Extrato</h2>
          <p className="text-sm text-slate-500">Linha a linha: bruto, cada taxa, líquido e a data de liberação. Correção é lançamento novo, nunca edição do antigo.</p>
        </div>
        {lines.length === 0 ? (
          <Empty>Seu primeiro recebimento aparece aqui, com cada taxa separada.</Empty>
        ) : (
          <Table label="Extrato financeiro">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-semibold">Recebido em</th>
                <th className="px-3 py-2 font-semibold">Como</th>
                <th className="px-3 py-2 text-right font-semibold">Bruto</th>
                <th className="px-3 py-2 text-right font-semibold">Taxas</th>
                <th className="px-3 py-2 text-right font-semibold">Líquido</th>
                <th className="px-3 py-2 font-semibold">Libera em</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((line) => (
                <tr key={line.id}>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{formatDateBR(line.occurredOn)}</td>
                  <td className="px-3 py-2 text-slate-700">
                    {line.kind === "estorno" ? "Estorno" : line.method}
                    <span className="block text-xs text-slate-500">{line.rule}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-700">{money(line.grossCents)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-rose-700">
                    {line.feesCents === 0 ? "—" : `− ${money(Math.abs(line.feesCents))}`}
                    <span className="block text-xs text-slate-500">processamento {money(Math.abs(line.processorFeeCents))} · plataforma {money(Math.abs(line.platformFeeCents))}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-900">{money(line.netCents)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{line.released ? "Liberado" : formatDateBR(line.availableOn)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>


      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">Risco, retenção e disputas</h2>
          <p className="text-sm text-slate-500">
            Sem reserva escondida: lojista estabelecido retém zero. Conta nova retém 10% do cartão por até {RISK_RULES.retentionDays} dias, declarado por venda com motivo e data.
            O fundo de garantia sai da nossa margem (20% do markup + margem de antecipação), nunca do seu dinheiro.
          </p>
        </div>
        {risk.cardPaused ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{risk.cardPauseReason}</p> : null}
        {risk.debtCents > 0 ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Saldo negativo de estorno: {money(risk.debtCents)} a compensar. As próximas vendas abatem a dívida e o saque libera ao quitar.
          </p>
        ) : null}
        {!risk.kycApproved ? <p className="text-sm text-slate-600">Cadastro em análise: você já recebe, mas o saque libera quando a análise aprovar.</p> : null}
        <p className="text-sm tabular-nums text-slate-600">
          Retido declarado agora: <strong>{money(risk.heldCents)}</strong> · Exposição na janela de contestação: {money(risk.exposureCents)} de {money(risk.exposureLimitCents)}
        </p>
        {risk.retentions.length > 0 ? (
          <Table label="Retenções declaradas">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-3 py-2 font-semibold">Motivo</th><th className="px-3 py-2 text-right font-semibold">Valor</th><th className="px-3 py-2 font-semibold">Libera em</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {risk.retentions.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2 text-slate-700">{row.reason}<span className="block text-xs text-slate-500">{row.rule}</span></td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-900">{money(row.amountCents)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{formatDateBR(row.releaseOn)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>Nenhuma retenção ativa. {risk.newAccount ? "Conta nova: vendas de cartão retêm 10% declarados por até 30 dias." : "Conta estabelecida: retenção zero."}</Empty>
        )}
        {risk.disputes.length > 0 ? (
          <Table label="Disputas de cartão">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-3 py-2 font-semibold">Chargeback</th><th className="px-3 py-2 text-right font-semibold">Valor</th><th className="px-3 py-2 font-semibold">Prazo de defesa</th><th className="px-3 py-2 font-semibold">Ação</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {risk.disputes.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2 text-slate-700">Aberto em {formatDateBR(row.openedOn)} · {row.status === "aberta" ? "aguardando defesa" : row.status === "defesa_enviada" ? "defesa enviada" : row.status}</td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-900">{money(row.amountCents)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{formatDateBR(row.deadlineOn)}</td>
                  <td className="px-3 py-2">{row.status === "aberta" ? <DefenseButton disputeId={row.id} /> : <span className="text-sm text-slate-500">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : null}
      </Card>

      <Card className="space-y-3" >
        <div id="antecipar">
          <h2 className="font-bold text-slate-900">Antecipar e simular</h2>
          <p className="text-sm text-slate-500">
            A cotação é a própria tela: marque “Antecipar” numa venda de cartão e veja a taxa financeira e a taxa da plataforma separadas, sem etapa escondida.
            Tabela de preço versão {PRICE_TABLE.version}, vigente desde {formatDateBR(PRICE_TABLE.effectiveFrom)}.
          </p>
        </div>
        <FeeSimulator marginBp={marginBp} marginFixedCents={marginFixedCents} anticipationMarginMonthlyBp={anticipationMarginBp} />
      </Card>
    </div>
  );
}
