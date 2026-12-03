"use client";

import { useState } from "react";
import { submitBuyerAction, submitLeadAction } from "@/app/pagar/[token]/actions";
import { installmentSurchargeCents } from "@/lib/asaas-fees";
import { maskCpfOrCnpj, maskPhone } from "@/lib/masks";
import { cents, splitBalance } from "@/lib/money";
import { FormError } from "./dialog";
import { buttonClass, Field, inputClass, money } from "./ui";

// "3x de R$ 40,00". Se o total não divide, o resto fica na 1ª parcela e o rótulo avisa.
function installmentLabel(totalCents: number, count: number): string {
  const [first, ...rest] = splitBalance(cents(totalCents), count);
  const base = rest[0] ?? first;
  return first === base ? `${count}x de ${money(base)}` : `${count}x de ${money(base)} (a 1ª de ${money(first)})`;
}

// Compra pelo link: ao enviar, o servidor cria a cobrança e a página dela assume (Pix ou cartão, ou a chave Pix manual do lojista).
export function BuyerForm({ token, priceCents, maxInstallments = 1, marginBp, marginFixedCents }: { token: string; priceCents: number; maxInstallments?: number; marginBp?: number; marginFixedCents?: number }) {
  const [installments, setInstallments] = useState(1);
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [document, setDocument] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await submitBuyerAction(token, { nome, whatsapp, document, installments });
      if (result.ok) {
        window.location.assign(`/pagar/${result.chargeToken}`);
        return;
      }
      setError(result.error);
    } catch {
      setError("Não foi possível concluir agora. Tente de novo em instantes.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
      <h2 className="font-bold text-slate-900">Seus dados</h2>
      <Field label="Nome">
        <input className={inputClass} name="nome" autoComplete="name" required maxLength={120} value={nome} onChange={(event) => setNome(event.target.value)} />
      </Field>
      <Field label="WhatsApp">
        <input className={inputClass} name="whatsapp" type="tel" inputMode="tel" autoComplete="tel" required value={whatsapp} onChange={(event) => setWhatsapp(maskPhone(event.target.value))} placeholder="(00) 00000-0000" />
      </Field>
      <Field label="CPF/CNPJ" hint="Opcional, para emitir nota fiscal">
        <input className={inputClass} name="document" inputMode="numeric" autoComplete="off" value={document} onChange={(event) => setDocument(maskCpfOrCnpj(event.target.value))} placeholder="000.000.000-00" />
      </Field>
      {maxInstallments > 1 ? (
        <Field label="Parcelas" hint="No cartão. Pix é sempre à vista">
          <select className={inputClass} name="installments" value={installments} onChange={(event) => setInstallments(Number(event.target.value))}>
            {Array.from({ length: Math.min(maxInstallments, priceCents) }, (_, index) => index + 1).map((count) => (
              <option key={count} value={count}>
                {installmentLabel(priceCents + installmentSurchargeCents(priceCents, count, { marginBp, marginFixedCents }), count)}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <FormError message={error} />
      <button type="submit" disabled={busy} className={`${buttonClass} w-full py-3 text-base`}>
        {busy ? "Enviando..." : "Continuar para o pagamento"}
      </button>
    </form>
  );
}

// Imóvel: só colhe o interesse. Nada de documento nem de pagamento.
export function InterestForm({ token }: { token: string }) {
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [mensagem, setMensagem] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await submitLeadAction(token, { nome, whatsapp, mensagem });
      if (result.ok) setSent(true);
      else setError(result.error);
    } catch {
      setError("Não foi possível concluir agora. Tente de novo em instantes.");
    }
    setBusy(false);
  }

  if (sent) {
    return (
      <section role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center text-sm font-semibold text-emerald-800">
        Recebemos o seu interesse. Entraremos em contato pelo WhatsApp.
      </section>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
      <h2 className="font-bold text-slate-900">Tenho interesse</h2>
      <Field label="Nome">
        <input className={inputClass} name="nome" autoComplete="name" required maxLength={120} value={nome} onChange={(event) => setNome(event.target.value)} />
      </Field>
      <Field label="WhatsApp">
        <input className={inputClass} name="whatsapp" type="tel" inputMode="tel" autoComplete="tel" required value={whatsapp} onChange={(event) => setWhatsapp(maskPhone(event.target.value))} placeholder="(00) 00000-0000" />
      </Field>
      <Field label="Mensagem">
        <textarea className={inputClass} name="mensagem" rows={3} maxLength={1000} value={mensagem} onChange={(event) => setMensagem(event.target.value)} />
      </Field>
      <FormError message={error} />
      <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
        {busy ? "Enviando..." : "Enviar interesse"}
      </button>
    </form>
  );
}
