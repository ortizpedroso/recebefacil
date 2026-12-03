"use client";

import { useState, useTransition } from "react";
import { resendVerificationAction } from "@/app/entrar/actions";

export function VerifyBanner({ email }: { email: string }) {
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-950 sm:px-6 print:hidden">
      <span>{note || `Confirme seu e-mail: enviamos um link para ${email}.`}</span>
      <button
        type="button"
        disabled={pending}
        className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-white px-3 py-1.5 text-[13px] font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-60 sm:min-h-0"
        onClick={() =>
          start(async () => {
            const result = await resendVerificationAction();
            setNote(result.ok ? `Link enviado de novo para ${email}. Confira também o spam.` : result.error ?? "");
          })
        }
      >
        {pending ? "Enviando..." : "Reenviar link"}
      </button>
    </div>
  );
}
