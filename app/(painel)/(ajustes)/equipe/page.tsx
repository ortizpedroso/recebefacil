import { asc, eq } from "drizzle-orm";
import { InviteForm, MemberActions } from "@/components/settings-forms";
import { Card } from "@/components/ui";
import { grantablePermissions, parsePermissions, roleLabel } from "@/lib/access";
import { members } from "@/lib/schema";
import { requireSession } from "@/lib/session";

// Rótulos das extras que a pessoa tem além do papel.
function extras(json: string) {
  const own = parsePermissions(json);
  return grantablePermissions.filter((item) => own.includes(item.value)).map((item) => item.label);
}

const VISIBLE_EXTRAS = 3;

// Até 3 rótulos à mostra; o resto vira "+N" com a lista completa no tooltip.
function ExtrasSummary({ labels }: { labels: string[] }) {
  if (labels.length === 0) return null;
  const rest = labels.slice(VISIBLE_EXTRAS);
  const pill = "mt-1 mr-1 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-semibold text-emerald-700";
  return (
    <span className="block" title={`${labels.length} ${labels.length === 1 ? "permissão extra" : "permissões extras"}: ${labels.join(", ")}`}>
      {labels.slice(0, VISIBLE_EXTRAS).map((label) => (
        <span key={label} className={pill}>
          {label}
        </span>
      ))}
      {rest.length ? <span className={pill}>{`+${rest.length} ${rest.length === 1 ? "permissão" : "permissões"}`}</span> : null}
    </span>
  );
}

export default async function EquipePage() {
  const session = await requireSession();
  const team = await session.db.select().from(members).where(eq(members.organizationId, session.org.id)).orderBy(asc(members.name));
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h2 className="font-bold text-slate-900">Adicionar pessoa</h2>
        <InviteForm />
      </Card>
      <Card className="space-y-3">
        <h2 className="font-bold text-slate-900">Pessoas</h2>
        <p className="text-sm text-slate-500">Seu acesso agora é de {roleLabel(session.role)}.</p>
        <ul className="divide-y divide-slate-100">
          {team.map((member) => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block truncate font-semibold text-slate-900">{member.name}</span>
                <span className="block truncate text-[13px] text-slate-500">{member.email}</span>
                {extras(member.permissions).map((label) => (
                  <span key={label} className="mt-1 inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[12px] font-semibold text-emerald-700">
                    {label}
                  </span>
                ))}
              </span>
              <MemberActions member={{ id: member.id, name: member.name, email: member.email, role: member.role, permissions: parsePermissions(member.permissions).filter((value) => grantablePermissions.some((item) => item.value === value)) }} />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
