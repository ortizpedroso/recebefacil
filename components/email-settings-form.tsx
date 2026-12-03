"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveEmailAction, testEmailAction } from "@/app/actions";
import type { EmailView } from "@/lib/mailer";
import { FormError } from "./dialog";
import { toast } from "./toast";
import { buttonClass, Card, Field, inputClass, secondaryButtonClass } from "./ui";

export function EmailSettingsForm({ view, ownerEmail }: { view: EmailView; ownerEmail: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, setPending] = useState<"" | "salvar" | "testar">("");

  return (
    <Card>
      <form
        className="space-y-4"
        autoComplete="off"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          setPending("salvar");
          setError("");
          const result = await saveEmailAction(new FormData(form));
          setPending("");
          if (!result.ok) {
            setError(result.error);
            return;
          }
          form.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => (input.value = ""));
          toast("Configuração de e-mail salva.");
          router.refresh();
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-900">E-mail (recuperação de senha e avisos)</h2>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${view.configured ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
            {view.configured ? "Configurado" : "Não configurado"}
          </span>
        </div>
        <p className="text-sm text-slate-600">
          Use uma caixa de e-mail do seu domínio, por exemplo nao-responda@seudominio.com.br. Na Hostinger, os dados ficam no hPanel, em E-mails, Configurações de conexão: servidor smtp.hostinger.com, porta 465. A senha fica cifrada e nunca volta para a tela.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Servidor SMTP">
            <input name="host" required className={inputClass} defaultValue={view.host || "smtp.hostinger.com"} />
          </Field>
          <Field label="Porta" hint="465 (SSL) ou 587 (STARTTLS)">
            <select name="port" className={inputClass} defaultValue={String(view.port || 465)}>
              <option value="465">465</option>
              <option value="587">587</option>
            </select>
          </Field>
          <Field label="E-mail que envia" hint="também é o usuário do SMTP">
            <input name="user" type="email" required className={inputClass} defaultValue={view.user} placeholder="nao-responda@seudominio.com.br" />
          </Field>
          <Field label="Senha do e-mail" hint={view.password ? "deixe em branco para manter" : undefined}>
            <input name="password" type="password" autoComplete="new-password" className={inputClass} placeholder={view.password ? "configurada ••••••••" : "senha da caixa de e-mail"} />
          </Field>
          <Field label="Nome de quem envia" hint="opcional">
            <input name="fromName" className={inputClass} defaultValue={view.fromName} placeholder="RecebeFácil" />
          </Field>
        </div>
        <FormError message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className={buttonClass} disabled={pending !== ""}>
            {pending === "salvar" ? "Salvando..." : "Salvar e-mail"}
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            disabled={pending !== "" || !view.configured}
            onClick={async () => {
              setPending("testar");
              setError("");
              const result = await testEmailAction();
              setPending("");
              if (!result.ok) {
                setError(result.error);
                return;
              }
              toast(`E-mail de teste enviado para ${ownerEmail}.`);
            }}
          >
            {pending === "testar" ? "Enviando..." : "Enviar e-mail de teste"}
          </button>
        </div>
      </form>
    </Card>
  );
}
