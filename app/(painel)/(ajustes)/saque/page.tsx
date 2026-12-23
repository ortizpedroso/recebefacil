import Link from "next/link";
import { Card, money, Table } from "@/components/ui";
import { FeeSimulator, WithdrawForm } from "@/components/withdraw";
import { canMember } from "@/lib/access";
import { formatDateTimeBR, todayIn } from "@/lib/dates";
import { ASAAS_FEES, PRICE_TABLE } from "@/lib/fees";
import { formatPercentBp } from "@/lib/money";
import { loadPlatformSettings } from "@/lib/platform-settings";
import { activeCourtesy } from "@/lib/promotions";
import { requireSession } from "@/lib/session";
import { refreshSubaccountStatus, SUBACCOUNT_LABEL } from "@/lib/subaccount";
import { loadWallet, WITHDRAWAL_LABEL } from "@/lib/withdrawals";
import { FEE_REASONS, PUBLIC_CLAIMS } from "@/lib/transparency";

export const dynamic = "force-dynamic";

const percent = (bp: number) => `${formatPercentBp(bp)}%`;

export default async function SaquePage() {
  const session = await requireSession();
  const { db, org } = session;
  const settings = await loadPlatformSettings(db);
  const status = org.asaasAccountId ? await refreshSubaccountStatus(db, org, settings).catch(() => org.asaasAccountStatus) : "";
  const wallet = org.asaasAccountId ? await loadWallet(db, { ...org, asaasAccountStatus: status }, settings) : null;
  const courtesy = Boolean(await activeCourtesy(db, org.id, todayIn(org.timezone)));
  const { marginBp, marginFixedCents } = courtesy ? { marginBp: 0, marginFixedCents: 0 } : settings;
  const anticipationMarginBp = courtesy ? 0 : PRICE_TABLE.platform.anticipationMarginMonthlyBp;
  const rows: [string, string, string][] = [
    ["Pix recebido", `${money(ASAAS_FEES.pixCents + marginFixedCents)} por cobrança (${money(ASAAS_FEES.pixCents)} processamento + ${money(marginFixedCents)} plataforma)`, "Após confirmação do Pix, sujeito a KYC, risco e disputa"],
    ["Boleto pago", `${money(ASAAS_FEES.boletoCents + marginFixedCents)} por boleto`, `${ASAAS_FEES.boletoSettlementDays} dia útil depois do pagamento`],
    ...ASAAS_FEES.card.map((tier): [string, string, string] => [tier.label, `${money(tier.fixedCents + marginFixedCents)} + ${percent(tier.bp + marginBp)} do valor`, `${ASAAS_FEES.cardSettlementDays} dias por parcela, ou antecipado`]),
    ["Antecipação do cartão à vista", `${percent(ASAAS_FEES.anticipation.cashMonthlyBp + anticipationMarginBp)} ao mês (${percent(ASAAS_FEES.anticipation.cashMonthlyBp)} financeira + ${percent(anticipationMarginBp)} da plataforma)`, "Opcional, até 2 dias úteis"],
    ["Antecipação do cartão parcelado", `${percent(ASAAS_FEES.anticipation.installmentMonthlyBp + anticipationMarginBp)} ao mês por parcela antecipada (${percent(ASAAS_FEES.anticipation.installmentMonthlyBp)} financeira + ${percent(anticipationMarginBp)} da plataforma)`, "Opcional, até 2 dias úteis"],
    ["Saque por Pix", `Sem tarifa da plataforma, a partir de ${money(PRICE_TABLE.platform.withdrawalPixMinCents)}`, "Após saldo disponível e conta aprovada"],
  ];

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h2 className="font-bold text-slate-900">Sua conta de recebimento</h2>
        {!org.asaasAccountId ? (
          <div className="space-y-2 text-sm text-slate-600">
            <p>
              {org.asaasWalletId
                ? "Sua empresa recebe numa conta Asaas própria, ligada pela chave. O saldo e o saque dela ficam no app ou no site do Asaas."
                : "Você ainda não tem conta de recebimento. Abra a sua em Recebimentos, no modo Integrado."}
            </p>
            {org.asaasWalletId ? null : (
              <Link href="/recebimentos" className="font-semibold text-teal-700 hover:underline">
                Ir para Recebimentos
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-sm text-slate-500">Saldo disponível para saque</p>
                <p className="text-2xl font-bold tabular-nums text-slate-900">{wallet && wallet.balanceCents !== null ? money(wallet.balanceCents) : "Indisponível agora"}</p>
              </div>
              <p className="text-sm text-slate-600">
                {org.asaasAccountName} · <span className="font-semibold">{SUBACCOUNT_LABEL[status]}</span>
              </p>
            </div>
            {status === "aprovada" && wallet && wallet.balanceCents !== null ? (
              canMember(session, "saque.solicitar") ? (
                <WithdrawForm balanceCents={wallet.balanceCents} feeCents={wallet.nextFeeCents} defaultPixKey={org.pixKey} />
              ) : (
                <p className="text-sm text-slate-600">Só um administrador pode pedir saque.</p>
              )
            ) : (
              <p className="text-sm text-slate-600">
                {status === "reprovada"
                  ? "O Asaas reprovou a conta. Confira o e-mail do Asaas para saber o que falta ou fale com o suporte."
                  : "O saque fica liberado quando o Asaas aprovar sua conta. Fique de olho no e-mail: ele pode pedir documentos."}
              </p>
            )}
            {wallet ? (
              <p className="text-[13px] text-slate-500">
                Saques neste mês: {wallet.usedThisMonth}. {FEE_REASONS.withdrawal}
              </p>
            ) : null}
          </>
        )}
      </Card>

      {wallet && wallet.history.length > 0 ? (
        <Card className="space-y-3">
          <h2 className="font-bold text-slate-900">Saques</h2>
          <Table>
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-semibold">Pedido em</th>
                <th className="px-3 py-2 font-semibold">Valor</th>
                <th className="px-3 py-2 font-semibold">Tarifa</th>
                <th className="px-3 py-2 font-semibold">Destino</th>
                <th className="px-3 py-2 font-semibold">Situação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {wallet.history.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{formatDateTimeBR(row.createdAt)}</td>
                  <td className="px-3 py-2 font-medium tabular-nums text-slate-900">{money(row.amountCents)}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{row.feeCents === 0 ? "Sem tarifa" : money(row.feeCents)}</td>
                  <td className="px-3 py-2 text-slate-700">{row.pixKey}</td>
                  <td className="px-3 py-2 text-slate-700">
                    {WITHDRAWAL_LABEL[row.status]}
                    {row.failReason ? <span className="block text-xs text-rose-700">{row.failReason}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}

      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">Todas as taxas</h2>
          <p className="text-sm text-slate-500">
            {courtesy ? (
              <>As taxas do Asaas são cobradas pela instituição que guarda seu dinheiro. Sua empresa está em cortesia: a plataforma não soma margem nenhuma. Cada taxa abaixo mostra a composição; o motivo de cada uma está na página de transparência e nos termos.</>
            ) : (
              <>
                As taxas do Asaas são cobradas pela instituição que guarda seu dinheiro. Além delas, a plataforma soma uma margem, já embutida nos valores abaixo: <strong className="text-slate-900">{money(marginFixedCents)}</strong> onde o Asaas cobra valor fixo e <strong className="text-slate-900">{percent(marginBp)}</strong> a mais onde cobra porcentagem (cartão). Cada taxa abaixo mostra a composição; o motivo de cada uma está na página de transparência e nos termos.
              </>
            )}
          </p>
        </div>
        <Table>
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2 font-semibold">O quê</th>
              <th className="px-3 py-2 font-semibold">Taxa</th>
              <th className="px-3 py-2 font-semibold">Quando o dinheiro fica disponível</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(([label, fee, when]) => (
              <tr key={label}>
                <td className="px-3 py-2 font-medium text-slate-900">{label}</td>
                <td className="px-3 py-2 text-slate-700">{fee}</td>
                <td className="px-3 py-2 text-slate-700">{when}</td>
              </tr>
            ))}
            <tr>
              <td className="px-3 py-2 font-medium text-slate-900">Taxa da plataforma</td>
              <td className="px-3 py-2 text-slate-700">{courtesy ? "Nenhuma, sua empresa está em cortesia" : `${money(marginFixedCents)} por pagamento, mais ${percent(marginBp)} do valor no cartão, descontado automaticamente`}</td>
              <td className="px-3 py-2 text-slate-700">No momento do pagamento</td>
            </tr>
          </tbody>
        </Table>
        <p className="text-[13px] text-slate-500">
          Tabela de preço versão {PRICE_TABLE.version}, vigente desde {PRICE_TABLE.effectiveFrom}. {PUBLIC_CLAIMS.openFees} Valores do parceiro podem mudar em nova versão avisada; a tabela oficial do parceiro está em{" "}
          <a href="https://www.asaas.com/precos-e-taxas" target="_blank" rel="noopener noreferrer" className="font-semibold text-teal-700 hover:underline">
            asaas.com/precos-e-taxas
          </a>
          .
        </p>
      </Card>

      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">Quanto chega na sua conta</h2>
          <p className="text-sm text-slate-500">Simule uma venda e veja cada taxa separada, inclusive a antecipação.</p>
        </div>
        <FeeSimulator marginBp={marginBp} marginFixedCents={marginFixedCents} anticipationMarginMonthlyBp={anticipationMarginBp} />
      </Card>
    </div>
  );
}
