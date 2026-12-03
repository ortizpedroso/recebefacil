"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestResetAction, resetPasswordAction, type AuthState, type ResetRequestState } from "@/app/entrar/actions";
import { buttonClass, Field, inputClass } from "@/components/ui";

export function RequestResetForm() {
  const [state, submit, pending] = useActionState(requestResetAction, { error: "", sent: false, email: "" } as ResetRequestState);
  if (state.sent) {
    return (
      <div className="space-y-4 text-sm text-slate-700">
        <p role="status">Se houver uma conta com {state.email}, o link para trocar a senha chega em alguns minutos. Confira também a caixa de spam.</p>
        <Link href="/entrar" className="font-semibold text-teal-800 hover:underline">Voltar para Entrar</Link>
      </div>
    );
  }
  return (
    <form action={submit} className="space-y-4">
      <Field label="E-mail da sua conta">
        <input name="email" type="email" required autoComplete="email" defaultValue={state.email} className={inputClass} />
      </Field>
      {state.error ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{state.error}</p> : null}
      <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>{pending ? "Aguarde..." : "Enviar link"}</button>
      <p className="text-center text-sm"><Link href="/entrar" className="font-semibold text-teal-800 hover:underline">Lembrei a senha</Link></p>
    </form>
  );
}

export function NewPasswordForm({ token }: { token: string }) {
  const [state, submit, pending] = useActionState(resetPasswordAction.bind(null, token), { error: "", email: "", name: "" } as AuthState);
  return (
    <form action={submit} className="space-y-4">
      <Field label="Senha nova" hint="Pelo menos 8 caracteres.">
        <input name="senha" type="password" required minLength={8} autoComplete="new-password" className={inputClass} />
      </Field>
      {state.error ? (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {state.error} <Link href="/esqueci-senha" className="font-semibold underline">Pedir outro link</Link>
        </p>
      ) : null}
      <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>{pending ? "Aguarde..." : "Salvar senha nova"}</button>
    </form>
  );
}
