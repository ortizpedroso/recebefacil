"use client";

import { DECLINE_LABEL, DECLINE_REASONS, MAX_DECLINE_NOTE, type DeclineReason } from "@/lib/quote";
import { Field, inputClass } from "./ui";

export type DeclineValue = { reason: DeclineReason; note: string };
export const EMPTY_DECLINE: DeclineValue = { reason: "", note: "" };

// Componente controlado: quem chama guarda o valor e decide quando enviar. Tudo é opcional.
export function QuoteDeclineReasons({ value, onChange, title = "Por que você não vai seguir com este orçamento? (opcional)" }: { value: DeclineValue; onChange: (next: DeclineValue) => void; title?: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-slate-900">{title}</legend>
      <div className="space-y-2">
        {DECLINE_REASONS.map((reason) => (
          <label key={reason} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 hover:bg-slate-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-600/40">
            <input type="radio" name="declineReason" value={reason} className="h-4 w-4 accent-teal-700" checked={value.reason === reason} onChange={() => onChange({ ...value, reason })} />
            <span>{DECLINE_LABEL[reason]}</span>
          </label>
        ))}
      </div>
      <Field label="Quer contar mais? (opcional)">
        <textarea className={inputClass} rows={3} maxLength={MAX_DECLINE_NOTE} value={value.note} onChange={(event) => onChange({ ...value, note: event.target.value })} />
      </Field>
    </fieldset>
  );
}
