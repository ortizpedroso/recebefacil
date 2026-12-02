import { eraseLeadAction } from "@/app/actions";
import { ConfirmAction } from "@/components/confirm-action";
import { Card, Empty, Title } from "@/components/ui";
import { canMember } from "@/lib/access";
import { loadLeads } from "@/lib/lead";
import { requireSession } from "@/lib/session";

export default async function LeadsPage() {
  const session = await requireSession();
  const leads = await loadLeads(session.db, session.org.id);
  const canErase = canMember(session, "clientes.dados");
  return (
    <div className="space-y-4">
      <Title hint="Interessados em produtos de imóvel que preencheram o formulário de interesse.">Leads</Title>
      <Card>
        {leads.length === 0 ? (
          <Empty>Nenhum lead ainda.</Empty>
        ) : (
          leads.map((lead) => (
            <div key={lead.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-slate-200 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">{lead.name}</p>
                <p className="text-slate-500">{lead.whatsapp}</p>
                {lead.message ? <p className="mt-1 whitespace-pre-line text-slate-600">{lead.message}</p> : null}
              </div>
              {canErase ? <ConfirmAction label="Apagar" confirmLabel="Apagar lead" message="O lead será apagado." action={eraseLeadAction.bind(null, lead.id)} className="text-[#EF4444]" danger /> : null}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
