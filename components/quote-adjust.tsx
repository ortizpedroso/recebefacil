"use client";

import { useState, useTransition } from "react";
import { requestAdjustmentAction } from "@/app/o/[code]/actions";
import { FormError } from "./dialog";
import { buttonClass, Field, inputClass, secondaryButtonClass } from "./ui";

// Pedido de ajuste em texto livre. Serve também para o orçamento vencido, com o texto já preenchido.
export function QuoteAdjust({ code, expired = false }: { code: string; expired?: boolean }) {
  const [open, setOpen] = useState(expired);
  const [note, setNote] = useState(expired ? "Este orçamento venceu. Podem me enviar um novo?" : "");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  if (sent) return <p className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-center text-sm font-semibold text-teal-900" aria-live="polite">Pedido enviado. Avisamos o profissional. Quando ele atualizar, este mesmo link mostra a versão nova.</p>;
  if (!open) {
    return (
      <button type="button" className={`${secondaryButtonClass} w-full`} onClick={() => setOpen(true)}>
        Pedir ajuste
      </button>
    );
  }
  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
      <Field label={expired ? "Pedir um novo orçamento" : "O que você quer mudar?"} hint={expired ? "" : "Ex.: tire a tinta, eu já tenho. Inclua o pincel."}>
        <textarea className={inputClass} rows={3} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <FormError message={error} />
      <button
        type="button"
        className={`${buttonClass} w-full`}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError("");
            const result = await requestAdjustmentAction(code, note);
            if (result.ok) setSent(true);
            else setError(result.error ?? "Não foi possível enviar.");
          })
        }
      >
        {pending ? "Enviando…" : "Enviar pedido"}
      </button>
    </section>
  );
}
