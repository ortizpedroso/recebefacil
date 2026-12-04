import Link from "next/link";
import { PlatformChart } from "@/components/charts";
import { Card, money, Table } from "@/components/ui";
import { formatDateBR, monthName } from "@/lib/dates";
import { entryLabel, shiftMonth, type PlatformReport } from "@/lib/platform-revenue";

export type ReportView = "empresa" | "plataforma";

// Só o dono da plataforma vê esta chave. Quem decide o que aparece é a página, no servidor.
export function ReportViewSwitch({ current }: { current: ReportView }) {
  const tab = (view: ReportView, label: string, href: string) => (
    <Link
      href={href}
      aria-current={current === view ? "page" : undefined}
      className={`rounded-lg px-4 py-1.5 text-sm font-semibold ${current === view ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Qual relatório" className="inline-flex rounded-xl bg-slate-100 p-1">
      {tab("empresa", "Minha empresa", "/relatorios")}
      {tab("plataforma", "Plataforma", "/relatorios?visao=plataforma")}
    </nav>
  );
}

const monthTitle = (month: string) => {
  const name = monthName(`${month}-01`);
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} de ${month.slice(0, 4)}`;
};
const monthHref = (month: string) => `/relatorios?visao=plataforma&mes=${month}`;

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="flex flex-col gap-1">
      <span className="text-sm font-medium text-slate-500">{label}</span>
      <strong className="text-2xl font-bold tabular-nums">{value}</strong>
      {hint ? <span className="text-xs text-slate-500">{hint}</span> : null}
    </Card>
  );
}

export function PlatformRevenueView({ report, isCurrentMonth }: { report: PlatformReport; isCurrentMonth: boolean }) {
  const { month, totals, entries } = report;
  const previous = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const nav = "rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link className={nav} href={monthHref(previous)}>
          ‹ {monthName(`${previous}-01`)}
        </Link>
        <h2 className="text-lg font-bold text-slate-900">{monthTitle(month)}</h2>
        {isCurrentMonth ? (
          <span className="w-24" />
        ) : (
          <Link className={nav} href={monthHref(next)}>
            {monthName(`${next}-01`)} ›
          </Link>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Ficou para a plataforma" value={money(totals.total)} hint="Já descontada a taxa do Asaas" />
        <Stat label="Mensalidades" value={money(totals.mensalidades)} />
        <Stat label="Margem dos pagamentos" value={money(totals.margem)} />
        <Stat label="Mensalidades ativas por mês" value={money(report.recurringCents)} hint={`${report.activeSubscriptions} ${report.activeSubscriptions === 1 ? "assinatura" : "assinaturas"} em dia, preço cheio do plano`} />
      </div>
      <Card>
        <h2 className="mb-3 font-bold text-slate-900">Últimos 12 meses</h2>
        <PlatformChart rows={report.series} />
      </Card>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">Entradas de {monthName(`${month}-01`)}</h2>
          <a className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800" href={`/api/relatorios/plataforma?mes=${month}`}>
            Baixar CSV
          </a>
        </div>
        {entries.length === 0 ? (
          <p className="text-sm text-slate-500">Nenhuma entrada neste mês. Mensalidades e pagamentos confirmados pelo Asaas aparecem aqui.</p>
        ) : (
          <Table label="Entradas da plataforma">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-semibold">Data</th>
                <th className="px-3 py-2 font-semibold">Tipo</th>
                <th className="px-3 py-2 font-semibold">Empresa</th>
                <th className="px-3 py-2 text-right font-semibold">Cliente pagou</th>
                <th className="px-3 py-2 text-right font-semibold">Taxa Asaas</th>
                <th className="px-3 py-2 text-right font-semibold">Repasse ao lojista</th>
                <th className="px-3 py-2 text-right font-semibold">Plataforma</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((entry) => (
                <tr key={entry.id} className={entry.reversal ? "text-rose-700" : "text-slate-700"}>
                  <td className="px-3 py-2 tabular-nums">{formatDateBR(entry.occurredOn)}</td>
                  <td className="px-3 py-2">{entryLabel(entry)}</td>
                  <td className="px-3 py-2 font-medium">{entry.company}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(entry.grossCents)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(entry.asaasFeeCents)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{entry.kind === "margem" ? money(entry.merchantCents) : "-"}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(entry.platformCents)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
