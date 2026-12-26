import Link from "next/link";
import { FeeSimulator } from "@/components/withdraw";
import { Card, Empty, Table, Title, buttonClass, inputClass, money, secondaryButtonClass, smallButtonClass, smallPrimaryClass } from "@/components/ui";
import { registerReturnAction, respondRefundAction } from "@/app/actions";
import { listRefundRequests, REFUND_REASON_LABEL, REFUND_STATUS_LABEL } from "@/lib/refund-queue";
import type { RefundReason } from "@/lib/refund-mediation";
import { formatDateBR, todayIn } from "@/lib/dates";
import { PRICE_TABLE } from "@/lib/fees";
import { listFinancialEntries } from "@/lib/financial-ledger";
import { monthlyMinimumState, panelSummary, statementLines } from "@/lib/financial-panel";
import { loadPlatformSettings } from "@/lib/platform-settings";
import { activeCourtesy } from "@/lib/promotions";
import { requireSession } from "@/lib/session";
import { assessRisk, RISK_RULES } from "@/lib/risk";
import { DefenseButton } from "@/components/defense-button";
import { DISPUTE_OMISSION_POLICY, FEE_REASONS, PUBLIC_CLAIMS, SCOPE_POLICY, CANCELLATION_POLICY } from "@/lib/transparency";

export const dynamic = "force-dynamic";

// Tela única do dinheiro (spec v2): você tem, vai receber e ganhou este mês, previsão por data,
// extrato linha a linha e os caminhos de sacar/antecipar/simular sem três nomes para o mesmo dinheiro.
export default async function FinanceiroPage() {
  const session = await requireSession();
  const { db, org } = session;
  const today = todayIn(org.timezone);
  const risk = await assessRisk(db, org, today);
  const [entries, refundRequests, settings, courtesy] = await Promise.all([
    listFinancialEntries(db, org.id, 500),
    listRefundRequests(db, org.id),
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
        <h2 className="font-bold text-slate-900">Medidor de risco: {risk.score}/100 ({risk.band})</h2>
        <p className="text-sm text-slate-600">{risk.totalLock ? "Trava total ativa: venda, vitrine, afiliação, antecipação e saque pausados até resolver clientes e revisão." : risk.level===1 ? "Alerta de risco: corrija os motivos abaixo para não subir de nível." : "Operação regular: saque sem trava arbitrária, reserva zero para estabelecido limpo."}</p>
        {risk.reasons.length ? <ul className="list-disc pl-5 text-sm text-slate-700">{risk.reasons.map((r)=><li key={r}>{r}</li>)}</ul> : <p className="text-sm text-slate-500">Sem motivo de risco relevante nos últimos 30 dias.</p>}
        <p className="text-[13px] text-slate-500">Como baixar: responda clientes e mediações em 24h, corrija página/promessa, pause afiliado problemático, complete KYC e declare lançamento antes de pico de vendas. Defesa em 5 dias e recurso por outra pessoa quando houver trava.</p>
      </Card>

      <Card className="space-y-2">
        <h2 className="font-bold text-slate-900">Mínimo mensal abatível</h2>
        <p className="text-sm text-slate-600">
          {monthlyMinimum.inFreePeriod
            ? `Você está nos primeiros ${PRICE_TABLE.platform.monthlyMinimumFreeDays} dias grátis, até ${formatDateBR(monthlyMinimum.freeUntilOn)}.`
            : `Mínimo de ${money(monthlyMinimum.minimumCents)} neste mês. Taxas da plataforma já abatidas: ${money(monthlyMinimum.platformFeesThisMonthCents)}. ${monthlyMinimum.remainingCents > 0 ? `Faltam ${money(monthlyMinimum.remainingCents)} em taxas para zerar o mínimo.` : "Mínimo já coberto pelas suas vendas."}`}
        </p>
        <p className="text-[13px] text-slate-500">{FEE_REASONS.monthlyMinimum} Conta cancelada não recebe mínimo.</p>
      </Card>

      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">A receber, por data</h2>
          <p className="text-sm text-slate-500">Cada valor já é o líquido, depois de processamento e plataforma. A data é a previsão de liberação, sujeita a KYC, risco e disputa.</p>
        </div>
        {summary.byDate.length === 0 ? (
          <Empty>Nada a liberar nos próximos dias. Venda no Pix entra em “Você tem” após a confirmação do meio, se não houver trava de KYC, risco ou disputa.</Empty>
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
          <p className="text-sm text-slate-500">Linha a linha: bruto, taxa de processamento, taxa da plataforma, líquido, regra e data de liberação. Correção é lançamento novo, nunca edição do antigo.</p>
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
                    <span className="block text-xs text-slate-500">processamento {money(Math.abs(line.processorFeeCents))} · plataforma {money(Math.abs(line.platformFeeCents))}<span className="block">Processamento paga o parceiro que liquida; plataforma paga o RecebeFácil.</span></span>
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
          <h2 className="font-bold text-slate-900">Cancelamentos e mediação</h2>
          <p className="text-sm text-slate-500">
            Pedido do comprador com relógio claro: arrependimento legal em 7 dias você tem 24 horas para agir — sem resposta, a plataforma reembolsa integral e debita sua conta (markup devolvido, custo do processador seu). Garantia, defeito ou política da loja: 72 horas úteis; sem acordo vira mediação com prova, sem reembolso automático. Débito sem saldo vira saldo negativo, bloqueia saque e compensa nas próximas vendas.
          </p>
        </div>
        {refundRequests.length === 0 ? (
          <Empty>Nenhum pedido de cancelamento.</Empty>
        ) : (
          <div className="space-y-3">
            {refundRequests.map((row) => (
              <article key={row.id} className="space-y-2 rounded-lg border border-slate-100 bg-slate-50 p-3">
                <p className="text-sm text-slate-700">
                  <strong>{REFUND_REASON_LABEL[row.reason as RefundReason] ?? row.reason}</strong> · {money(row.amountCents)} · {REFUND_STATUS_LABEL[row.status]}
                  {row.merchantDeadlineAt && row.status === "aguardando_lojista" ? <> · responda até {new Date(row.merchantDeadlineAt).toLocaleString("pt-BR")}</> : null}
                </p>
                <p className="text-sm text-slate-600">{row.buyerEmail}{row.description ? ` — ${row.description}` : ""}</p>
                {row.digitalConsumed ? <p className="text-sm text-amber-800">Produto digital consta como consumido (prova na mediação; não trava arrependimento legal).</p> : null}
                {row.decisionNote ? <p className="text-sm text-slate-600">{row.decisionNote}</p> : null}
                {row.status === "reembolsado" ? (
                  <p className="text-sm tabular-nums text-slate-700">
                    Reembolsado {money(row.refundedCents)} ao comprador · débito seu {money(row.merchantDebitCents)} · markup devolvido {money(row.markupReturnedCents)} · custo do processador {money(row.processorCostCents)}
                  </p>
                ) : null}
                {row.productKind === "fisico" ? (
                  <p className="text-sm text-slate-600">
                    Devolução física: {row.returnStatus === "devolvido" ? "devolvido" : row.returnStatus === "nao_devolvido" ? "não devolvido (registrado)" : "aguardando devolução"}
                    {row.returnNote ? ` — ${row.returnNote}` : ""}
                  </p>
                ) : null}
                {row.status === "aguardando_lojista" || row.status === "mediacao_com_prova" ? (
                  <form action={async (formData: FormData) => { "use server"; await respondRefundAction(formData); }} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="requestId" value={row.id} />
                    <label className="text-sm text-slate-600">Valor parcial (opcional)<input name="amount" inputMode="decimal" placeholder="total" className={inputClass} /></label>
                    <label className="min-w-52 flex-1 text-sm text-slate-600">Sua resposta/defesa<input name="note" className={inputClass} /></label>
                    <button type="submit" name="action" value="aprovou" className={smallPrimaryClass}>Aprovar reembolso</button>
                    <button type="submit" name="action" value="recusou" className={smallButtonClass}>Discordar com defesa</button>
                  </form>
                ) : null}
                {row.productKind === "fisico" && row.returnStatus === "aguardando_devolucao" ? (
                  <form action={async (formData: FormData) => { "use server"; await registerReturnAction(formData); }} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="requestId" value={row.id} />
                    <label className="min-w-52 flex-1 text-sm text-slate-600">Registro da devolução<input name="note" className={inputClass} /></label>
                    <button type="submit" name="returned" value="sim" className={smallButtonClass}>Produto devolvido</button>
                    <button type="submit" name="returned" value="nao" className={smallButtonClass}>Não devolvido</button>
                  </form>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </Card>

      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">Risco, retenção e disputas</h2>
          <p className="text-sm text-slate-500">
            Lojista estabelecido tem retenção padrão zero, sem reserva escondida. Conta nova retém 10% do cartão por até {RISK_RULES.retentionDays} dias, declarado por venda com valor, motivo, regra e data. Exceção em conta estabelecida só com motivo concreto registrado. O fundo de garantia sai da nossa margem (20% do markup + margem de antecipação), é reserva da plataforma e não sai do seu saldo.
          </p>
        </div>
        {risk.cardPaused ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{risk.cardPauseReason}</p> : null}
        {risk.debtCents > 0 ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Saldo negativo de estorno/chargeback: {money(risk.debtCents)} a compensar. {FEE_REASONS.chargeback}
          </p>
        ) : null}
        {!risk.kycApproved ? <p className="text-sm text-slate-600">{FEE_REASONS.kyc}</p> : null}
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
          <Empty>Nenhuma retenção ativa. {risk.newAccount ? "Conta nova: vendas de cartão podem reter 10% declarados por até 30 dias." : "Conta estabelecida: retenção padrão zero, salvo motivo concreto registrado."}</Empty>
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

      <Card className="space-y-2"><h2 className="font-bold text-slate-900">Escopo: só pagamento/checkout</h2><p className="text-sm text-slate-600">{SCOPE_POLICY.paymentOnly}</p><p className="text-sm text-slate-600">{SCOPE_POLICY.physical}</p><p className="text-sm text-slate-600">{SCOPE_POLICY.digital}</p><p className="text-sm text-slate-600">{SCOPE_POLICY.refundExecution}</p><p className="text-sm text-slate-600">{SCOPE_POLICY.refundCosts}</p><p className="text-sm text-slate-600">{SCOPE_POLICY.returnExample}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.merchantLoss}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.flow}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.costs}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.digitalPhysical}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.platformError}</p><p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{CANCELLATION_POLICY.withdrawnNoBalance}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.advanceIsRegressiveCredit}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.retentionAndExposure}</p><p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{CANCELLATION_POLICY.withdrawalRight}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.afterWithdrawal}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.riskRetention}</p><p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{CANCELLATION_POLICY.merchantDisappears}</p><p className="text-sm text-slate-600">{CANCELLATION_POLICY.debtMitigations}</p><p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{CANCELLATION_POLICY.numericExample}</p></Card>
      <Card className="space-y-2"><h2 className="font-bold text-slate-900">Garantia e omissão</h2><p className="text-sm text-slate-600">{DISPUTE_OMISSION_POLICY.text}</p><p className="text-sm text-slate-600">{PUBLIC_CLAIMS.descriptor}</p></Card>
      <Card className="space-y-3" >
        <div id="antecipar">
          <h2 className="font-bold text-slate-900">Antecipar e simular</h2>
          <p className="text-sm text-slate-500">
            A cotação é a própria tela: marque “Antecipar” e veja taxa financeira e taxa da plataforma separadas, com o motivo de cada uma. Antecipação é opcional e depende de aprovação.
            Tabela de preço versão {PRICE_TABLE.version}, vigente desde {formatDateBR(PRICE_TABLE.effectiveFrom)}.
          </p>
        </div>
        <FeeSimulator marginBp={marginBp} marginFixedCents={marginFixedCents} anticipationMarginMonthlyBp={anticipationMarginBp} />
      </Card>
    </div>
  );
}
