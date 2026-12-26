"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import type { AuthState } from "@/app/entrar/actions";
import { Logo } from "@/components/logo";
import { buttonClass, Field, inputClass } from "@/components/ui";
import { ACCEPTANCE_ITEMS } from "@/lib/risk-score";

type Props = { mode: "entrar" | "criar"; action: (state: AuthState, form: FormData) => Promise<AuthState>; ownerCode?: boolean };

export function AuthForm({ mode, action, ownerCode = false }: Props) {
  const [showPassword, setShowPassword] = useState(false);
  const [state, submit, pending] = useActionState(action, { error: "", email: "", name: "" });
  const creating = mode === "criar";
  return (
    <form action={submit} className="space-y-4">
      {creating ? (
        <Field label="Seu nome">
          <input name="nome" required minLength={2} autoComplete="name" defaultValue={state.name} className={inputClass} />
        </Field>
      ) : null}
      <Field label="E-mail">
        <input name="email" type="email" required autoComplete="email" defaultValue={state.email} className={inputClass} />
      </Field>
      <Field label="Senha" hint={creating ? "Pelo menos 8 caracteres." : undefined}>
        <span className="relative block">
          <input name="senha" type={showPassword ? "text" : "password"} required minLength={creating ? 8 : 1} autoComplete={creating ? "new-password" : "current-password"} className={`${inputClass} pr-20`} />
          <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute inset-y-0 right-0 px-3 text-sm font-semibold text-teal-800 hover:underline">
            {showPassword ? "Ocultar" : "Mostrar"}
          </button>
        </span>
      </Field>
      {creating ? null : (
        <p className="-mt-2 text-right text-sm">
          <Link href="/esqueci-senha" className="text-teal-800 hover:underline">Esqueci a senha</Link>
        </p>
      )}
      {creating && ownerCode ? (
        <Field label="Código do dono">
          <input name="codigo" autoComplete="off" className={inputClass} />
        </Field>
      ) : null}
      {creating ? (
        <fieldset className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <legend className="px-1 text-sm font-semibold text-slate-800">Antes de contratar, confirme cada regra</legend>
          {ACCEPTANCE_ITEMS.map((item, index) => (
            <label key={item} className="flex items-start gap-2 text-sm text-slate-700">
              <input name={`aceite${index + 1}`} type="checkbox" value="sim" required className="mt-1 h-4 w-4 shrink-0" />
              <span>{item}</span>
            </label>
          ))}
          <p className="text-xs text-slate-500">Textos completos: <Link href="/termos" className="font-semibold text-teal-800 hover:underline">Termos</Link>, <Link href="/legal/vitrine" className="font-semibold text-teal-800 hover:underline">Vitrine e afiliados</Link> e <Link href="/privacidade" className="font-semibold text-teal-800 hover:underline">Privacidade</Link>.</p>
        </fieldset>
      ) : null}
      {state.error ? (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {state.error}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>
        {pending ? "Aguarde..." : creating ? "Criar conta grátis" : "Entrar"}
      </button>
      <p className="text-center text-sm text-slate-600">
        {creating ? (
          <>
            Já tem conta? <Link href="/entrar" className="font-semibold text-teal-800 hover:underline">Entrar</Link>
          </>
        ) : (
          <>
            Ainda não tem conta? <Link href="/criar-conta" className="font-semibold text-teal-800 hover:underline">Criar conta grátis</Link>
          </>
        )}
      </p>
    </form>
  );
}

export function AuthPage({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#F8FAFC] px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center text-center">
          <Logo />
          <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">{title}</h1>
          <p className="mt-1 text-sm text-slate-600">{hint}</p>
        </div>
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm">{children}</div>
        {/* <a> e não <Link>: o Link pré-carrega o endereço, e esta rota apaga o cookie da demonstração. */}
        <a href="/demo/sair" className="mx-auto flex min-h-11 w-fit items-center gap-1 rounded-lg px-3 text-sm font-semibold text-slate-700 hover:bg-white">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Voltar para o site
        </a>
      </div>
    </main>
  );
}
