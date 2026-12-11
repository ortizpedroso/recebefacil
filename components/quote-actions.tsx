"use client";

import { MessageCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelQuoteAction, duplicateQuoteAction, markQuoteLostAction, pauseQuoteFollowupAction, sendQuoteAction } from "@/app/actions";
import { CopyButton } from "./copy-button";
import { FormError } from "./dialog";
import { EMPTY_DECLINE, QuoteDeclineReasons } from "./quote-decline-reasons";
import { buttonClass, dangerButtonClass, secondaryButtonClass } from "./ui";

type Props = { quoteId: string; status: string; link: string; whatsapp: string | null };

export function QuoteActions({ quoteId, status, link, whatsapp }: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const run = (action: () => Promise<{ ok: boolean; error?: string; id?: string }>, then?: (id?: string) => void) =>
    start(async () => {
      setError("");
      const result = await action();
      if (!result.ok) return setError(result.error ?? "Não foi possível concluir.");
      if (then) then(result.id);
      else router.refresh();
    });
  const [losing, setLosing] = useState(false);
  const [decline, setDecline] = useState(EMPTY_DECLINE);
  const editable = status === "rascunho";
  const adjusting = status === "ajuste";
  const live = status === "enviado" || status === "vencido" || adjusting;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {editable ? (
          <>
            <button type="button" className={buttonClass} disabled={pending} onClick={() => run(() => sendQuoteAction(quoteId))}>
              Marcar como enviado
            </button>
            <Link href={`/orcamentos/${quoteId}/editar`} className={secondaryButtonClass}>
              Editar
            </Link>
          </>
        ) : null}
        {adjusting ? (
          <Link href={`/orcamentos/${quoteId}/editar`} className={buttonClass}>
            Revisar e reenviar
          </Link>
        ) : null}
        {status === "recusado" ? (
          <Link href={`/orcamentos/${quoteId}/editar`} className={buttonClass}>
            Reabrir e editar
          </Link>
        ) : null}
        {live && !adjusting ? (
          <Link href={`/orcamentos/${quoteId}/editar`} className={secondaryButtonClass}>
            Editar e reenviar
          </Link>
        ) : null}
        {editable || live ? (
          <>
            <CopyButton text={link} className={secondaryButtonClass} doneMessage="Link do orçamento copiado">
              Copiar link
            </CopyButton>
            {whatsapp ? (
              <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={secondaryButtonClass}>
                <MessageCircle className="h-4 w-4" />
                WhatsApp
              </a>
            ) : null}
          </>
        ) : null}
        <button type="button" className={secondaryButtonClass} disabled={pending} onClick={() => run(() => duplicateQuoteAction(quoteId), (id) => router.push(`/orcamentos/${id}`))}>
          Duplicar
        </button>
        {live ? (
          <button type="button" className={secondaryButtonClass} disabled={pending} onClick={() => setLosing((open) => !open)}>
            Marcar como perdido
          </button>
        ) : null}
        {editable || status === "enviado" || adjusting ? (
          <button type="button" className={dangerButtonClass} disabled={pending} onClick={() => confirm("Cancelar este orçamento? O link deixa de funcionar para o cliente.") && run(() => cancelQuoteAction(quoteId))}>
            Cancelar
          </button>
        ) : null}
      </div>
      {live && losing ? (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <QuoteDeclineReasons value={decline} onChange={setDecline} title="Por que o cliente não seguiu com este orçamento? (opcional)" />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={dangerButtonClass} disabled={pending} onClick={() => run(() => markQuoteLostAction(quoteId, decline), () => router.refresh())}>
              Confirmar como perdido
            </button>
            <button type="button" className={secondaryButtonClass} disabled={pending} onClick={() => setLosing(false)}>
              Voltar
            </button>
          </div>
        </div>
      ) : null}
      {editable ? <p className="text-[13px] text-slate-500">Mande o link pelo WhatsApp e marque como enviado. O cliente só consegue abrir depois disso.</p> : null}
      <FormError message={error} />
    </div>
  );
}

// Pausa ou retoma os retornos automáticos do orçamento. O profissional é quem sabe que o cliente respondeu.
export function FollowupToggle({ quoteId, paused }: { quoteId: string; paused: boolean }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const toggle = () =>
    start(async () => {
      setError("");
      const result = await pauseQuoteFollowupAction(quoteId, !paused);
      if (!result.ok) return setError(result.error ?? "Não foi possível concluir.");
      router.refresh();
    });
  return (
    <div className="space-y-1">
      <button type="button" className={secondaryButtonClass} disabled={pending} onClick={toggle}>
        {paused ? "Retomar" : "Pausar retomada"}
      </button>
      <FormError message={error} />
    </div>
  );
}
