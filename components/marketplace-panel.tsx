"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { decideAffiliationAction, moderationAction, reportAppealAction, reportDefenseAction, requestAffiliationAction } from "@/app/actions";
import { copyText } from "./copy-button";
import { toast } from "./toast";
import { buttonClass, Card, money, secondaryButtonClass, Title } from "./ui";

type Available = { id: string; name: string; merchant: string; priceCents: number; commissionBp: number; approval: string };
type LinkRow = { id: string; productId: string; product: string; other: string; code: string; commissionBp: number; status: string; note: string };
type CommissionRow = { id: string; product: string; grossCents: number; netCents: number; commissionCents: number; merchantCents: number; status: string; availableOn: string; paidOn: string };
type ReportRow = { id: string; protocol: string; product: string; status: string; sanction: string; decision: string; createdAt: string };
type EventRow = { id: string; action: string; reason: string; createdAt: string };

const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 2 : 0).replace(".", ",")}%`;

export function MarketplacePanel({ origin, available, received, mine, earned, paid, reports, events, isOwner, allReports, status }: {
  origin: string; available: Available[]; received: LinkRow[]; mine: LinkRow[];
  earned: CommissionRow[]; paid: CommissionRow[]; reports: ReportRow[]; events: EventRow[];
  isOwner: boolean; allReports: ReportRow[]; status: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const run = async (fn: (data: FormData) => Promise<{ ok: boolean; error?: string }>, data: FormData, success: string) => {
    setPending(true);
    const result = await fn(data);
    setPending(false);
    toast(result.ok ? success : result.error ?? "Não foi possível concluir.");
    if (result.ok) router.refresh();
  };
  const form = (fn: (data: FormData) => Promise<{ ok: boolean; error?: string }>, success: string) => async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await run(fn, new FormData(event.currentTarget), success);
  };
  const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm";
  return (
    <div className="space-y-5">
      <Title hint="Vitrine opt-in, afiliação com link rastreado e comissão após a janela de arrependimento.">Vitrine e afiliados</Title>
      {status !== "ativo" ? <p className="rounded-xl border border-rose-200 bg-rose-50 p-4 font-semibold text-rose-800">Sua conta está {status} na vitrine. Veja as denúncias abaixo para defesa ou recurso.</p> : null}

      <Card className="space-y-3">
        <h2 className="font-bold">Produtos para divulgar</h2>
        {available.length === 0 ? <p className="text-sm text-slate-500">Nenhum produto de outro lojista na vitrine agora.</p> : available.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div><p className="font-semibold">{p.name}</p><p className="text-sm text-slate-500">{p.merchant} · {money(p.priceCents)} · comissão {pct(p.commissionBp)} do líquido · aprovação {p.approval}</p></div>
            <form onSubmit={form(requestAffiliationAction, "Pedido de afiliação enviado.")}>
              <input type="hidden" name="catalogItemId" value={p.id} />
              <button disabled={pending} className={buttonClass} type="submit">Pedir afiliação</button>
            </form>
          </div>
        ))}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">Minhas afiliações</h2>
        {mine.length === 0 ? <p className="text-sm text-slate-500">Você ainda não pediu afiliação.</p> : mine.map((link) => {
          const url = `${origin}/vitrine/${link.productId}?ref=${link.code}`;
          return (
            <div key={link.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div><p className="font-semibold">{link.product}</p><p className="text-sm text-slate-500">{link.other} · {pct(link.commissionBp)} · {link.status}{link.note ? ` · ${link.note}` : ""}</p></div>
              {link.status === "aprovada" ? <button className={secondaryButtonClass} onClick={async () => toast((await copyText(url)) ? "Link de afiliado copiado." : "Não deu para copiar.")}>Copiar meu link</button> : null}
            </div>
          );
        })}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">Pedidos para meus produtos</h2>
        {received.length === 0 ? <p className="text-sm text-slate-500">Nenhum pedido recebido. Ligue a vitrine num produto para aceitar afiliados.</p> : received.map((link) => (
          <div key={link.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            <div><p className="font-semibold">{link.product}</p><p className="text-sm text-slate-500">Afiliado: {link.other} · {pct(link.commissionBp)} · {link.status}</p></div>
            {link.status === "pendente" ? (
              <span className="flex gap-2">
                <form onSubmit={form(decideAffiliationAction, "Afiliado aprovado.")}><input type="hidden" name="linkId" value={link.id} /><input type="hidden" name="approve" value="sim" /><button disabled={pending} className={buttonClass} type="submit">Aprovar</button></form>
                <form onSubmit={form(decideAffiliationAction, "Afiliado recusado.")}><input type="hidden" name="linkId" value={link.id} /><button disabled={pending} className={secondaryButtonClass} type="submit">Recusar</button></form>
              </span>
            ) : null}
          </div>
        ))}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">Comissões que ganhei</h2>
        {earned.length === 0 ? <p className="text-sm text-slate-500">Nenhuma comissão ainda.</p> : earned.map((c) => (
          <p key={c.id} className="border-t border-slate-100 pt-2 text-sm">
            <strong>{c.product}</strong> · venda {money(c.grossCents)} · líquido {money(c.netCents)} · sua comissão <strong>{money(c.commissionCents)}</strong> · {c.status} · libera em {c.availableOn}
          </p>
        ))}
        <h2 className="pt-2 font-bold">Comissões que paguei como lojista</h2>
        {paid.length === 0 ? <p className="text-sm text-slate-500">Nenhuma comissão paga ainda.</p> : paid.map((c) => (
          <p key={c.id} className="border-t border-slate-100 pt-2 text-sm">
            <strong>{c.product}</strong> · venda {money(c.grossCents)} · líquido {money(c.netCents)} · afiliado {money(c.commissionCents)} · você {money(c.merchantCents)} · {c.status}
          </p>
        ))}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-bold">Denúncias contra meus produtos</h2>
        {reports.length === 0 ? <p className="text-sm text-slate-500">Nenhuma denúncia.</p> : reports.map((r) => (
          <div key={r.id} className="space-y-2 border-t border-slate-100 pt-3">
            <p className="text-sm"><strong>{r.protocol}</strong> · {r.product} · {r.status}{r.sanction ? ` · sanção: ${r.sanction}` : ""}</p>
            {r.decision ? <p className="text-sm text-slate-600">Decisão: {r.decision}</p> : null}
            {(r.status === "recebida" || r.status === "remocao_cautelar") ? (
              <form className="space-y-2" onSubmit={form(reportDefenseAction, "Defesa enviada.")}>
                <input type="hidden" name="reportId" value={r.id} />
                <textarea name="defense" required rows={3} className={input} placeholder="Sua licença/autorização: contrato, nota, link, arquivo-fonte…" />
                <button disabled={pending} className={buttonClass} type="submit">Enviar defesa em até 5 dias</button>
              </form>
            ) : null}
            {(r.status === "decidida_procedente" || r.status === "decidida_improcedente") ? (
              <form className="space-y-2" onSubmit={form(reportAppealAction, "Recurso enviado.")}>
                <input type="hidden" name="reportId" value={r.id} />
                <textarea name="appeal" required rows={3} className={input} placeholder="Fundamente o recurso em até 10 dias…" />
                <button disabled={pending} className={secondaryButtonClass} type="submit">Recorrer</button>
              </form>
            ) : null}
          </div>
        ))}
        {events.length ? <details><summary className="cursor-pointer text-sm font-semibold">Trilha de moderação</summary>{events.map((e) => <p key={e.id} className="pt-1 text-xs text-slate-500">{e.createdAt.slice(0, 16).replace("T", " ")} · {e.action}{e.reason ? ` · ${e.reason}` : ""}</p>)}</details> : null}
      </Card>

      {isOwner ? (
        <Card className="space-y-3">
          <h2 className="font-bold">Moderação da plataforma (dono)</h2>
          {allReports.length === 0 ? <p className="text-sm text-slate-500">Nenhuma denúncia na fila.</p> : allReports.map((r) => (
            <form key={r.id} className="space-y-2 border-t border-slate-100 pt-3" onSubmit={form(moderationAction, "Moderação registrada.")}>
              <p className="text-sm"><strong>{r.protocol}</strong> · {r.product} · {r.status}</p>
              <input type="hidden" name="reportId" value={r.id} />
              <textarea name="note" rows={2} className={input} placeholder="Fundamento da decisão (obrigatório para decidir)" />
              <label className="flex gap-2 text-sm"><input type="checkbox" name="largeScale" value="sim" /> Pirataria dolosa em escala (banimento imediato se procedente)</label>
              <span className="flex flex-wrap gap-2">
                <button disabled={pending} name="action" value="remover_cautelar" className={secondaryButtonClass} type="submit">Remoção cautelar</button>
                <button disabled={pending} name="action" value="procedente" className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white" type="submit">Procedente: suspender/banir</button>
                <button disabled={pending} name="action" value="improcedente" className={buttonClass} type="submit">Improcedente: restaurar</button>
                <button disabled={pending} name="action" value="recurso_manter" className={secondaryButtonClass} type="submit">Recurso: manter</button>
                <button disabled={pending} name="action" value="recurso_reverter" className={secondaryButtonClass} type="submit">Recurso: reverter</button>
              </span>
            </form>
          ))}
        </Card>
      ) : null}
    </div>
  );
}
