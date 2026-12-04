"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDateBR } from "@/lib/dates";
import type { Offer } from "@/lib/offer";

// A campanha termina no fim do último dia, no horário de Brasília.
const endOf = (iso: string) => Date.parse(`${iso}T23:59:59-03:00`);

function left(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  if (days > 0) return `${days} ${days === 1 ? "dia" : "dias"} e ${hours}h`;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

// O relógio só aparece depois de montar no navegador: a hora do servidor e a do aparelho nunca batem no segundo.
function useCountdown(endsOn: string | null) {
  const [ms, setMs] = useState<number | null>(null);
  useEffect(() => {
    if (!endsOn) return;
    const tick = () => setMs(endOf(endsOn) - Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [endsOn]);
  return ms;
}

const monthsText = (months: number) => (months === 1 ? "na 1ª mensalidade" : `nas ${months} primeiras mensalidades`);

export function PromoBanner({ offer, href, cta }: { offer: Offer; href?: string; cta?: string }) {
  const ms = useCountdown(offer.endsOn);
  if (ms !== null && ms <= 0) return null;
  const spots = offer.spotsLeft === null ? "" : offer.spotsLeft === 1 ? " Resta 1 vaga." : ` Restam ${offer.spotsLeft} vagas.`;
  return (
    <section aria-label={`Campanha ${offer.name}`} className="bg-slate-900 text-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-3">
        <div className="space-y-0.5">
          <p className="text-sm font-semibold uppercase tracking-wide text-amber-300">{offer.name}</p>
          <p className="text-base font-bold sm:text-lg">
            {offer.percentOff}% de desconto {monthsText(offer.months)}
          </p>
          <p className="text-sm text-slate-300">
            {offer.endsOn ? `Só para quem contratar até ${formatDateBR(offer.endsOn)}.` : ""}
            {spots} Vale na primeira assinatura. Sem fidelidade, cancele quando quiser.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {ms !== null ? (
            <p role="timer" className="rounded-lg bg-white/10 px-3 py-1.5 text-sm tabular-nums">
              Termina em <span className="font-bold">{left(ms)}</span>
            </p>
          ) : null}
          {href ? (
            <Link href={href} className="rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-slate-900 hover:bg-amber-300">
              {cta ?? "Garantir meu desconto"}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
