"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createPromotionAction, endPromotionAction, grantCourtesyAction, revokeCourtesyAction } from "@/app/actions";
import { formatDateBR } from "@/lib/dates";
import { ConfirmAction } from "./confirm-action";
import { FormError } from "./dialog";
import { toast } from "./toast";
import { buttonClass, Card, Field, inputClass, smallButtonClass, smallPrimaryClass } from "./ui";

export function CourtesyControl({ organizationId, company, active, endsOn }: { organizationId: string; company: string; active: boolean; endsOn: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  if (active)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-500">{endsOn ? `até ${formatDateBR(endsOn)}` : "sem prazo"}</span>
        <ConfirmAction
          label="Tirar cortesia"
          confirmLabel="Tirar cortesia"
          message={`${company} volta à situação do plano. Sem assinatura paga, a empresa precisa escolher um plano para continuar vendendo.`}
          action={() => revokeCourtesyAction(organizationId)}
          className={smallButtonClass}
        />
      </div>
    );

  if (!open)
    return (
      <button type="button" className={smallButtonClass} onClick={() => setOpen(true)}>
        Dar cortesia
      </button>
    );

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        setError("");
        const result = await grantCourtesyAction(organizationId, new FormData(event.currentTarget));
        setPending(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        toast(`${company} está em cortesia.`);
        setOpen(false);
        router.refresh();
      }}
    >
      <label className="text-xs text-slate-600">
        Até (vazio = sem prazo)
        <input type="date" name="endsOn" className={`${inputClass} mt-1`} />
      </label>
      <button type="submit" className={smallPrimaryClass} disabled={pending}>
        {pending ? "Salvando..." : "Confirmar"}
      </button>
      <button type="button" className={smallButtonClass} onClick={() => setOpen(false)}>
        Voltar
      </button>
      <p className="w-full text-xs text-slate-500">Se a empresa tiver assinatura no Asaas, ela é cancelada agora. Não paga mensalidade nem margem enquanto durar.</p>
      <div className="w-full">
        <FormError message={error} />
      </div>
    </form>
  );
}

export type PromotionRow = { id: string; name: string; percentOff: number; months: number; startsOn: string; endsOn: string; maxSignups: number | null; signups: number; running: boolean };

export function PromotionAdmin({ promotions, today }: { promotions: PromotionRow[]; today: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="font-bold text-slate-900">Campanha de desconto</h2>
        <p className="text-sm text-slate-500">
          Desconto na mensalidade para quem contratar pela primeira vez no período. O desconto fica gravado na assinatura de quem contratou e vale nas mensalidades escolhidas, mesmo depois que a campanha acabar. Aparece no site e na tela do plano. Só uma campanha por vez.
        </p>
      </div>

      {promotions.length > 0 ? (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {promotions.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-sm">
              <div>
                <p className="font-semibold text-slate-900">
                  {row.name} <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-semibold ${row.running ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{row.running ? "No ar" : "Agendada"}</span>
                </p>
                <p className="text-slate-600">
                  {row.percentOff}% em {row.months === 1 ? "1 mensalidade" : `${row.months} mensalidades`}, de {formatDateBR(row.startsOn)} a {formatDateBR(row.endsOn)}. {row.signups} {row.signups === 1 ? "adesão" : "adesões"}
                  {row.maxSignups !== null ? ` de ${row.maxSignups} vagas` : ""}.
                </p>
              </div>
              <ConfirmAction
                label={row.running ? "Encerrar agora" : "Apagar"}
                confirmLabel={row.running ? "Encerrar agora" : "Apagar"}
                message="A campanha sai do site e da tela do plano. Quem já contratou continua com o desconto até acabar."
                action={() => endPromotionAction(row.id)}
                className={smallButtonClass}
                danger
              />
            </li>
          ))}
        </ul>
      ) : null}

      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          setPending(true);
          setError("");
          const result = await createPromotionAction(new FormData(form));
          setPending(false);
          if (!result.ok) {
            setError(result.error);
            return;
          }
          form.reset();
          toast("Campanha criada.");
          router.refresh();
        }}
      >
        <div className="sm:col-span-2">
          <Field label="Nome da campanha" hint="aparece no topo do site">
            <input name="name" className={inputClass} placeholder="Black Friday RecebeFácil" required maxLength={60} />
          </Field>
        </div>
        <Field label="Desconto (%)" hint="de 1 a 90">
          <input name="percentOff" type="number" min={1} max={90} className={inputClass} required />
        </Field>
        <Field label="Quantas mensalidades com desconto" hint="de 1 a 36">
          <input name="months" type="number" min={1} max={36} className={inputClass} required />
        </Field>
        <Field label="Começa em">
          <input name="startsOn" type="date" min={today} defaultValue={today} className={inputClass} required />
        </Field>
        <Field label="Termina em" hint="último dia para contratar">
          <input name="endsOn" type="date" min={today} className={inputClass} required />
        </Field>
        <Field label="Limite de vagas" hint="opcional: vazio = sem limite">
          <input name="maxSignups" type="number" min={1} className={inputClass} />
        </Field>
        <div className="flex items-end">
          <button type="submit" className={`${buttonClass} w-full`} disabled={pending}>
            {pending ? "Criando..." : "Criar campanha"}
          </button>
        </div>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </form>
    </Card>
  );
}
