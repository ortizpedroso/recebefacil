"use client";

import { useState, useTransition } from "react";
import { saveQuoteDocumentAction } from "@/app/o/[code]/actions";
import { maskCpfOrCnpj } from "@/lib/masks";
import { FormError } from "./dialog";
import { buttonClass, Field, inputClass } from "./ui";

// Opcional e depois da aprovação, para o CPF não ficar entre a pessoa e o "sim".
export function QuoteDocument({ code }: { code: string }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  if (done) return <p className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-center text-sm font-semibold text-teal-900" aria-live="polite">CPF guardado para a nota fiscal. Obrigado!</p>;
  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
      <Field label="Quer nota fiscal? Informe seu CPF ou CNPJ" hint="Opcional. Usamos só para emitir a nota.">
        <input className={inputClass} inputMode="numeric" autoComplete="off" value={value} onChange={(event) => setValue(maskCpfOrCnpj(event.target.value))} />
      </Field>
      <FormError message={error} />
      <button
        type="button"
        className={`${buttonClass} w-full`}
        disabled={pending || value.trim() === ""}
        onClick={() =>
          start(async () => {
            setError("");
            const result = await saveQuoteDocumentAction(code, value);
            if (result.ok) setDone(true);
            else setError(result.error ?? "Não foi possível salvar.");
          })
        }
      >
        {pending ? "Salvando…" : "Guardar"}
      </button>
    </section>
  );
}
