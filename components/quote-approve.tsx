"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { approveQuoteAction, declineQuoteAction, viewQuoteAction } from "@/app/o/[code]/actions";
import { LINE_LABEL, mixesKinds, type LineKind } from "@/lib/quote";
import { maskPhone } from "@/lib/masks";
import { cents, formatBRL } from "@/lib/money";
import { FormError } from "./dialog";
import { EMPTY_DECLINE, QuoteDeclineReasons, type DeclineValue } from "./quote-decline-reasons";
import { QuoteAdjust } from "./quote-adjust";
import { buttonClass, Field, inputClass, secondaryButtonClass } from "./ui";

export type PublicLine = { id: string; description: string; includes: string; kind: LineKind; quantity: number; unitCents: number; removable: boolean };

const brl = (value: number) => formatBRL(cents(value));

// Tela de decisão do cliente. O total aqui é só para mostrar: quem fixa o preço é o servidor, a partir dos itens marcados.
export function QuoteApprove({ code, revision, lines, sentenceFor, needsContact, phoneHint }: { code: string; revision: number; lines: PublicLine[]; sentenceFor: Record<string, string>; needsContact: boolean; phoneHint: string }) {
  const [kept, setKept] = useState(() => new Set(lines.map((line) => line.id)));
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(phoneHint);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ payHref: string | null; sentence: string; totalCents: number } | null>(null);
  const [declined, setDeclined] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [decline, setDecline] = useState<DeclineValue>(EMPTY_DECLINE);
  const [pending, start] = useTransition();
  const router = useRouter();
  useEffect(() => {
    void viewQuoteAction(code);
  }, [code]);
  const showKinds = mixesKinds(lines);
  const total = lines.filter((line) => !line.removable || kept.has(line.id)).reduce((sum, line) => sum + line.quantity * line.unitCents, 0);
  const sentence = sentenceFor[String(total)] ?? "";
  if (declined) return <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-center text-sm font-semibold text-slate-600">Tudo bem. Avisamos o profissional que você recusou este orçamento.</section>;
  if (done) {
    return (
      <section className="space-y-3 rounded-xl border border-teal-200 bg-teal-50 p-5 text-center" aria-live="polite">
        <h2 className="text-lg font-bold text-teal-900">Orçamento aprovado. Obrigado!</h2>
        <p className="text-sm text-teal-900">Total {brl(done.totalCents)}</p>
        <p className="text-sm text-teal-900">{done.sentence}</p>
        {done.payHref ? (
          <Link href={done.payHref} className={buttonClass}>
            Pagar agora
          </Link>
        ) : null}
      </section>
    );
  }
  return (
    <>
      <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-slate-900">O que está incluído</h2>
        <ul className="divide-y divide-slate-100">
          {lines.map((line) => {
            const on = !line.removable || kept.has(line.id);
            return (
              <li key={line.id} className="py-3">
                <label className={`flex items-start gap-3 ${line.removable ? "cursor-pointer" : ""}`}>
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5 accent-teal-700"
                    checked={on}
                    disabled={!line.removable}
                    aria-label={line.removable ? `Incluir ${line.description}` : `${line.description} (obrigatório)`}
                    onChange={(event) =>
                      setKept((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(line.id);
                        else next.delete(line.id);
                        return next;
                      })
                    }
                  />
                  <span className={`min-w-0 flex-1 ${on ? "" : "opacity-50"}`}>
                    <span className="block font-semibold text-slate-900">{line.description}</span>
                    {line.includes ? <span className="block text-[13px] text-slate-500">{line.includes}</span> : null}
                    <span className="block text-xs text-slate-400">
                      {showKinds ? LINE_LABEL[line.kind] : ""}
                      {line.removable ? `${showKinds ? " · " : ""}opcional, desmarque se não quiser` : ""}
                    </span>
                  </span>
                  <span className={`shrink-0 text-sm font-semibold tabular-nums text-slate-900 ${on ? "" : "line-through opacity-50"}`}>{brl(line.quantity * line.unitCents)}</span>
                </label>
              </li>
            );
          })}
        </ul>
        <p className="flex justify-between border-t border-slate-100 pt-3 text-lg font-bold text-slate-900">
          <span>Total</span>
          <span className="tabular-nums">{brl(total)}</span>
        </p>
        {sentence ? <p className="text-sm text-slate-600">{sentence}</p> : null}
      </section>
      <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
        <Field label="Seu nome completo" hint="Vale como a sua aprovação.">
          <input className={inputClass} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        {needsContact ? (
          <>
            <Field label="Seu WhatsApp" hint="Para o profissional falar com você.">
              <input className={inputClass} inputMode="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(maskPhone(event.target.value))} />
            </Field>
            <Field label="Seu e-mail" hint="Enviamos a confirmação para cá.">
              <input className={inputClass} type="email" inputMode="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </Field>
          </>
        ) : null}
        {declining ? null : <FormError message={error} />}
        <button
          type="button"
          className={`${buttonClass} w-full`}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError("");
              const result = await approveQuoteAction(code, [...kept], name, revision, needsContact ? { phone, email } : undefined);
              if (!result.ok) return setError(result.error);
              setDone(result);
              router.refresh();
            })
          }
        >
          {pending ? "Aprovando…" : "Aprovar orçamento"}
        </button>
        {declining ? (
          <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-slate-50 p-4">
            <QuoteDeclineReasons value={decline} onChange={setDecline} />
            <FormError message={error} />
            <button
              type="button"
              className={`${buttonClass} w-full`}
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError("");
                  const result = await declineQuoteAction(code, { reason: decline.reason, note: decline.note });
                  if (result.ok) setDeclined(true);
                  else setError(result.error ?? "Não foi possível concluir.");
                })
              }
            >
              {pending ? "Enviando…" : "Confirmar recusa"}
            </button>
            <button type="button" className={`${secondaryButtonClass} w-full`} disabled={pending} onClick={() => setDeclining(false)}>
              Voltar
            </button>
          </section>
        ) : (
          <button type="button" className={`${secondaryButtonClass} w-full`} disabled={pending} onClick={() => setDeclining(true)}>
            Recusar
          </button>
        )}
        <QuoteAdjust code={code} />
        <p className="text-center text-xs text-slate-500">Ao aprovar, você concorda com o que está descrito acima. Guardamos seu nome, a data e o endereço de internet como registro do aceite.</p>
      </section>
    </>
  );
}
