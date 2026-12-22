"use client";

import { useState, useTransition } from "react";
import { submitDefenseAction } from "@/app/actions";
import { buttonClass } from "@/components/ui";

// Defesa em 1 clique: o pacote de evidências é montado no servidor, do que a plataforma já tem.
export function DefenseButton({ disputeId }: { disputeId: string }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className={buttonClass}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await submitDefenseAction(disputeId);
            setMessage(result.ok ? "Defesa enviada." : result.error);
          })
        }
      >
        {pending ? "Enviando…" : "Enviar defesa"}
      </button>
      {message ? <span className="text-sm text-slate-600">{message}</span> : null}
    </span>
  );
}
