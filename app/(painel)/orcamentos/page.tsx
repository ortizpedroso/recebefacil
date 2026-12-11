import Link from "next/link";
import { Avatar, buttonClass, Card, Empty, money, Pill, Title } from "@/components/ui";
import { formatDateBR, todayIn } from "@/lib/dates";
import { quoteBadge } from "@/lib/labels";
import { DECLINE_LABEL } from "@/lib/quote";
import { listQuotes } from "@/lib/quotes";
import { QuoteRowActions } from "@/components/quote-row-actions";
import { requireSession } from "@/lib/session";

export default async function OrcamentosPage() {
  const { db, org } = await requireSession();
  const { rows, counters } = await listQuotes(db, org.id, todayIn(org.timezone));
  const stats = [
    { label: "Enviados", value: counters.sent },
    { label: "Vistos", value: counters.viewed },
    { label: "Aprovados", value: counters.approved },
    { label: "Já pagaram", value: counters.paid },
  ];
  const lostBy = new Map<string, number>();
  for (const row of rows) if (row.status === "recusado") lostBy.set(row.declineReason, (lostBy.get(row.declineReason) ?? 0) + 1);
  const lost = [...lostBy.entries()]
    .map(([reason, count]) => ({ label: reason ? DECLINE_LABEL[reason as keyof typeof DECLINE_LABEL] : "Não informado", count }))
    .sort((a, b) => b.count - a.count);
  return (
    <div className="space-y-4">
      <Title hint={rows.length === 0 ? "Nenhum orçamento ainda." : `${rows.length} orçamento${rows.length === 1 ? "" : "s"}`} action={<Link href="/orcamentos/novo" className={buttonClass}>+ Orçamento</Link>}>
        Orçamentos
      </Title>
      {rows.length === 0 ? (
        <Empty title="Você ainda não fez nenhum orçamento" action={{ href: "/orcamentos/novo", label: "Fazer o primeiro orçamento" }}>
          O cliente recebe um link, vê o que está incluído, tira o que não quer e aprova. Aprovado, vira venda e ele segue para pagar.
        </Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                <p className="text-2xl font-bold tabular-nums text-slate-900">{stat.value}</p>
                <p className="text-[13px] text-slate-500">{stat.label}</p>
              </div>
            ))}
          </div>
          {lost.length > 0 ? (
            <Card className="space-y-2">
              <h2 className="font-bold text-slate-900">Por que perderam</h2>
              {lost.map((item) => (
                <p key={item.label} className="flex justify-between gap-3 text-sm">
                  <span className="min-w-0 break-words">{item.label}</span>
                  <span className="font-semibold tabular-nums">{item.count}</span>
                </p>
              ))}
            </Card>
          ) : null}
          <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-sm">
            {rows.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 hover:bg-slate-50 sm:flex-nowrap">
              <Link href={`/orcamentos/${row.id}`} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 sm:flex-nowrap">
                <Avatar name={row.clientName} className="h-9 w-9 text-xs sm:h-10 sm:w-10 sm:text-sm" />
                <div className="min-w-0 flex-1 basis-[calc(100%-3.5rem)] sm:basis-auto">
                  <span className="block truncate font-semibold text-slate-900">{row.clientName}</span>
                  <span className="block truncate text-[13px] text-slate-500">
                    {row.code} · {formatDateBR(row.quotedOn)} · válido até {formatDateBR(row.validUntil)}
                    {row.viewed ? " · visto" : ""}
                  </span>
                </div>
                <div className="flex w-full items-center justify-between gap-3 sm:w-auto sm:justify-end">
                  <Pill badge={quoteBadge(row.status)} />
                  <span className="min-w-24 text-right text-sm font-semibold tabular-nums text-slate-900">{money(row.totalCents)}</span>
                </div>
              </Link>
                <QuoteRowActions quoteId={row.id} status={row.status} />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
