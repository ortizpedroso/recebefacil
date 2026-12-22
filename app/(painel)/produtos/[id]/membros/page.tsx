import Link from "next/link";
import { notFound } from "next/navigation";
import { memberAdminDeleteAction, memberAdminMoveAction, saveMemberContentAction, saveMemberModuleAction } from "@/app/actions";
import { buttonClass, Field, inputClass, secondaryButtonClass, Title } from "@/components/ui";
import { listMemberAdmin } from "@/lib/member-admin";
import { catalogItems } from "@/lib/schema";
import { requireSession } from "@/lib/session";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function MembrosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { db, org } = await requireSession();
  const [item] = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, org.id), eq(catalogItems.id, id)));
  if (!item) notFound();
  const { modules, contents } = await listMemberAdmin(db, org.id, id);
  const moduleTitle = new Map(modules.map((m) => [m.id, m.title]));
  return (
    <div className="space-y-5">
      <Title hint="Módulos e conteúdos que o comprador vê em Meus produtos depois de pagar.">
        Membros · {item.name}
      </Title>
      <Link href="/produtos" className="text-sm font-semibold text-[#0A5C44] underline">Voltar para produtos</Link>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="font-bold text-slate-900">Módulos</h2>
        {modules.map((mod) => (
          <form key={mod.id} action={async (formData: FormData) => { "use server"; await saveMemberModuleAction(id, formData); }} className="grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-[1fr_140px_120px_auto]">
            <input type="hidden" name="id" value={mod.id} />
            <input name="title" defaultValue={mod.title} className={inputClass} aria-label="Título do módulo" />
            <input name="releaseAfterDays" type="number" min={0} defaultValue={mod.releaseAfterDays} className={inputClass} aria-label="Liberar após dias" />
            <select name="active" defaultValue={mod.active ? "sim" : "nao"} className={inputClass} aria-label="Publicado"><option value="sim">Publicado</option><option value="nao">Oculto</option></select>
            <span className="flex gap-1">
              <button className={secondaryButtonClass} type="submit">Salvar</button>
              <button className={secondaryButtonClass} formAction={async () => { "use server"; await memberAdminMoveAction(id, "module", mod.id, -1); }}>↑</button>
              <button className={secondaryButtonClass} formAction={async () => { "use server"; await memberAdminMoveAction(id, "module", mod.id, 1); }}>↓</button>
              <button className={secondaryButtonClass} formAction={async () => { "use server"; await memberAdminDeleteAction(id, "module", mod.id); }}>Excluir</button>
            </span>
          </form>
        ))}
        <form action={async (formData: FormData) => { "use server"; await saveMemberModuleAction(id, formData); }} className="grid gap-2 sm:grid-cols-[1fr_160px_auto]">
          <Field label="Novo módulo"><input name="title" required className={inputClass} placeholder="Ex.: Módulo 1 — Começo" /></Field>
          <Field label="Liberar após (dias)" hint="0 = na hora"><input name="releaseAfterDays" type="number" min={0} defaultValue={0} className={inputClass} /></Field>
          <button type="submit" className={`${buttonClass} self-end`}>Adicionar módulo</button>
        </form>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="font-bold text-slate-900">Conteúdos</h2>
        {contents.map((content) => (
          <form key={content.id} action={async (formData: FormData) => { "use server"; await saveMemberContentAction(id, formData); }} className="space-y-2 rounded-lg bg-slate-50 p-3">
            <input type="hidden" name="id" value={content.id} />
            <div className="grid gap-2 sm:grid-cols-2">
              <input name="title" defaultValue={content.title} className={inputClass} aria-label="Título" />
              <select name="moduleId" defaultValue={content.moduleId} className={inputClass} aria-label="Módulo">
                <option value="">Sem módulo</option>
                {modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
              <select name="kind" defaultValue={content.kind} className={inputClass} aria-label="Tipo">
                <option value="video">Vídeo incorporado</option><option value="pdf">PDF</option><option value="link">Link</option><option value="texto">Texto</option>
              </select>
              <input name="url" defaultValue={content.url} className={inputClass} placeholder="https://..." aria-label="Link" />
              <input name="releaseAfterDays" type="number" min={0} defaultValue={content.releaseAfterDays} className={inputClass} aria-label="Liberar após dias" />
              <select name="active" defaultValue={content.active ? "sim" : "nao"} className={inputClass} aria-label="Publicado"><option value="sim">Publicado</option><option value="nao">Oculto</option></select>
            </div>
            <textarea name="text" defaultValue={content.text} rows={2} className={inputClass} aria-label="Texto" />
            <p className="text-xs text-slate-500">{content.moduleId ? moduleTitle.get(content.moduleId) : "Sem módulo"} · {content.kind}</p>
            <span className="flex flex-wrap gap-1">
              <button className={secondaryButtonClass} type="submit">Salvar</button>
              <button className={secondaryButtonClass} formAction={async () => { "use server"; await memberAdminMoveAction(id, "content", content.id, -1); }}>↑</button>
              <button className={secondaryButtonClass} formAction={async () => { "use server"; await memberAdminMoveAction(id, "content", content.id, 1); }}>↓</button>
              <button className={secondaryButtonClass} formAction={async () => { "use server"; await memberAdminDeleteAction(id, "content", content.id); }}>Excluir</button>
            </span>
          </form>
        ))}
        <form action={async (formData: FormData) => { "use server"; await saveMemberContentAction(id, formData); }} className="space-y-2 border-t border-slate-100 pt-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Novo conteúdo"><input name="title" required className={inputClass} placeholder="Ex.: Aula 1" /></Field>
            <Field label="Módulo"><select name="moduleId" className={inputClass}><option value="">Sem módulo</option>{modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></Field>
            <Field label="Tipo"><select name="kind" className={inputClass}><option value="video">Vídeo incorporado</option><option value="pdf">PDF</option><option value="link">Link</option><option value="texto">Texto</option></select></Field>
            <Field label="Link" hint="YouTube, Vimeo, Panda, Bunny ou https"><input name="url" className={inputClass} placeholder="https://..." /></Field>
            <Field label="Liberar após (dias)"><input name="releaseAfterDays" type="number" min={0} defaultValue={0} className={inputClass} /></Field>
          </div>
          <Field label="Texto" hint="opcional"><textarea name="text" rows={2} className={inputClass} /></Field>
          <button type="submit" className={buttonClass}>Adicionar conteúdo</button>
        </form>
      </section>
    </div>
  );
}
