import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthPage } from "@/components/auth-form";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { BUYER_COOKIE, buyerFromToken } from "@/lib/buyer";
import { getDb } from "@/lib/db";
import { buyerPasswordLoginAction, consumeBuyerLinkAction, requestBuyerLinkAction } from "../actions";

export const metadata: Metadata = { title: "Meus produtos", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AlunoEntrarPage({ searchParams }: { searchParams: Promise<{ token?: string; enviado?: string; erro?: string; expirou?: string }> }) {
  const params = await searchParams;
  if (params.token) await consumeBuyerLinkAction(params.token);
  if (await buyerFromToken(await getDb(), (await cookies()).get(BUYER_COOKIE)?.value)) redirect("/aluno");
  return (
    <AuthPage title="Meus produtos" hint="Entre com o e-mail usado na compra.">
      <div className="space-y-5">
        {params.enviado ? <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Se esse e-mail tiver compra paga, o link de acesso chega em instantes.</p> : null}
        {params.expirou ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">Este link expirou ou já foi usado. Peça um novo.</p> : null}
        {params.erro ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">E-mail ou senha não conferem. Você também pode entrar pelo link.</p> : null}
        <form action={requestBuyerLinkAction} className="space-y-3">
          <Field label="E-mail da compra"><input name="email" type="email" required autoComplete="email" className={inputClass} placeholder="voce@email.com" /></Field>
          <button type="submit" className={`${buttonClass} w-full`}>Receber link de acesso</button>
        </form>
        <div className="flex items-center gap-3 text-xs text-slate-400"><span className="h-px flex-1 bg-slate-200" />ou com senha<span className="h-px flex-1 bg-slate-200" /></div>
        <form action={buyerPasswordLoginAction} className="space-y-3">
          <Field label="E-mail"><input name="email" type="email" required autoComplete="email" className={inputClass} /></Field>
          <Field label="Senha"><input name="senha" type="password" required autoComplete="current-password" className={inputClass} /></Field>
          <button type="submit" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-base font-bold text-slate-800">Entrar com senha</button>
        </form>
      </div>
    </AuthPage>
  );
}
