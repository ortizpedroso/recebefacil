"use client";

import { Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteQuoteAction } from "@/app/actions";

// Editável enquanto não foi decidido. Editar um enviado publica uma versão nova no mesmo link. Aprovado virou venda e não se apaga por aqui.
export function QuoteRowActions({ quoteId, status }: { quoteId: string; status: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const editable = ["rascunho", "enviado", "vencido", "ajuste"].includes(status);
  const deletable = status !== "aprovado";
  const remove = () => {
    if (!confirm(status === "rascunho" ? "Excluir este orçamento?" : "Excluir este orçamento? O link já enviado deixa de funcionar para o cliente.")) return;
    start(async () => {
      setError("");
      const result = await deleteQuoteAction(quoteId);
      if (!result.ok) return setError(result.error ?? "Não foi possível excluir.");
      router.refresh();
    });
  };
  if (!editable && !deletable) return null;
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      {editable ? (
        <Link href={`/orcamentos/${quoteId}/editar`} aria-label="Editar orçamento" title="Editar" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 sm:min-h-9 sm:min-w-9">
          <Pencil className="h-4 w-4" />
        </Link>
      ) : null}
      {deletable ? (
        <button type="button" aria-label="Excluir orçamento" title="Excluir" disabled={pending} onClick={remove} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-rose-700 hover:bg-rose-50 disabled:opacity-60 sm:min-h-9 sm:min-w-9">
          <Trash2 className="h-4 w-4" />
        </button>
      ) : null}
      {error ? <span role="alert" className="basis-full text-xs text-rose-700">{error}</span> : null}
    </div>
  );
}
