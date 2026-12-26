import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, Title } from "@/components/ui";
import { isPlatformOwner } from "@/lib/platform-owner";
import { requireSession } from "@/lib/session";
import { systemStatusReport, type SystemStatus } from "@/lib/system-status";

export const dynamic = "force-dynamic";
export const metadata = { title: "Status do sistema", robots: { index: false, follow: false } };

const BADGE: Record<SystemStatus, { label: string; className: string }> = {
  ok: { label: "OK", className: "bg-emerald-100 text-emerald-800" },
  pendente: { label: "Pendente", className: "bg-amber-100 text-amber-900" },
  erro: { label: "Erro", className: "bg-rose-100 text-rose-800" },
};

// Administração do dono, aba Status/Checklist (padrão EventosBR): cada conexão
// diz ok, pendente ou erro, com motivo e próxima ação. Nenhum segredo aparece.
export default async function StatusPage() {
  const session = await requireSession();
  if (!isPlatformOwner(session)) notFound();
  const report = await systemStatusReport(session.db);
  const groups = [...new Set(report.items.map((item) => item.group))];
  const checkedAt = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short", timeStyle: "medium", timeZone: "America/Sao_Paulo",
  }).format(new Date(report.at));

  return (
    <div className="space-y-4">
      <Title
        hint={`Ambiente: ${report.environment}. Conferido agora, ${checkedAt} (horário de Brasília). Só o dono da plataforma vê esta página.`}
        action={<Link href="/status" className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50">Conferir de novo</Link>}
      >
        Status do sistema
      </Title>

      <p className="text-sm font-medium text-slate-900">
        {report.readyForProduction ? (
          <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Pronto para produção</span>
        ) : (
          <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Ajustes pendentes</span>
        )}
      </p>
      <div className="grid grid-cols-3 gap-3">
        {(Object.keys(BADGE) as SystemStatus[]).map((status) => (
          <Card key={status} className="text-center">
            <p className="text-2xl font-bold tabular-nums text-slate-900">{report.summary[status]}</p>
            <span className={`mt-1 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[status].className}`}>{BADGE[status].label}</span>
          </Card>
        ))}
      </div>

      {groups.map((group) => (
        <Card key={group} className="space-y-1">
          <h2 className="pb-2 font-bold text-slate-900">{group}</h2>
          <ul className="grid gap-2 lg:grid-cols-2">
            {report.items.filter((item) => item.group === group).map((item) => (
              <li key={item.id} className={`flex flex-wrap items-start gap-3 rounded-md border px-3 py-2.5 ${item.status === "ok" ? "border-emerald-100 bg-emerald-50/50" : item.status === "erro" ? "border-rose-200 bg-rose-50/60" : "border-amber-100 bg-amber-50/50"}`}>
                <span className={`mt-0.5 inline-flex w-20 shrink-0 justify-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[item.status].className}`}>
                  {item.status === "ok" ? "✓ " : item.status === "erro" ? "✕ " : "! "}{BADGE[item.status].label}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-900">{item.label}</p>
                  <p className="text-sm text-slate-600">{item.status === "ok" ? item.reason : <><span className="font-semibold text-slate-800">Problema:</span> {item.reason}</>}</p>
                  {item.action !== "Nenhuma." ? (
                    <p className="mt-1 text-sm text-slate-500"><span className="font-semibold text-slate-700">Próxima ação:</span> {item.action}</p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
