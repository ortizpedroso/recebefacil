"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createReceiptAction } from "@/app/actions";
import { maskCpfOrCnpj, maskMoney } from "@/lib/masks";
import { FormError, Modal } from "./dialog";
import { toast } from "./toast";
import { buttonClass, Field, inputClass, secondaryButtonClass } from "./ui";

export type ReceiptPrefill = { clientName?: string; amount?: string; description?: string };

function ReceiptForm({ today, defaultText, prefill, onDone }: { today: string; defaultText: string; prefill?: ReceiptPrefill; onDone: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState({ clientName: prefill?.clientName ?? "", clientDocument: "", amount: prefill?.amount ? maskMoney(prefill.amount) : "", description: prefill?.description ?? "", text: defaultText, paidOn: today });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const set = (field: keyof typeof form, value: string) => setForm((current) => ({ ...current, [field]: value }));

  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        setPending(true);
        setError("");
        const result = await createReceiptAction(form);
        if (!result.ok) {
          setPending(false);
          setError(result.error);
          return;
        }
        toast("Recibo criado.");
        onDone();
        router.push(`/recibos/${result.id}`);
      }}
    >
      <Field label="Nome do cliente">
        <input className={inputClass} placeholder="Ex.: Ana Souza" value={form.clientName} onChange={(event) => set("clientName", event.target.value)} required maxLength={120} autoComplete="off" autoFocus />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="CPF ou CNPJ" hint="opcional">
          <input className={inputClass} inputMode="numeric" value={form.clientDocument} onChange={(event) => set("clientDocument", maskCpfOrCnpj(event.target.value))} autoComplete="off" />
        </Field>
        <Field label="Valor em reais">
          <input className={inputClass} inputMode="numeric" placeholder="0,00" value={form.amount} onChange={(event) => set("amount", maskMoney(event.target.value))} required />
        </Field>
      </div>
      <Field label="Referente a">
        <textarea className={inputClass} rows={3} placeholder="Ex.: Aula de reforço, mês de novembro" value={form.description} onChange={(event) => set("description", event.target.value)} required maxLength={500} />
      </Field>
      <Field label="Texto do recibo" hint="as lacunas {cliente}, {documento}, {valor}, {valor_extenso}, {referente}, {data} e {cidade} são preenchidas sozinhas">
        <textarea className={inputClass} rows={5} placeholder="Deixe vazio para usar o texto padrão." value={form.text} onChange={(event) => set("text", event.target.value)} maxLength={1000} />
      </Field>
      <Field label="Data do pagamento">
        <input className={inputClass} type="date" value={form.paidOn} onChange={(event) => set("paidOn", event.target.value)} required />
      </Field>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className={secondaryButtonClass} onClick={onDone}>
          Cancelar
        </button>
        <button type="submit" className={buttonClass} disabled={pending}>
          {pending ? "Gerando..." : "Gerar recibo"}
        </button>
      </div>
    </form>
  );
}

export function NewReceiptButton({ today, defaultText = "", first = false, prefill }: { today: string; defaultText?: string; first?: boolean; prefill?: ReceiptPrefill }) {
  // Vindo de "Emitir recibo" na cobrança, o formulário já abre preenchido.
  const [open, setOpen] = useState(Boolean(prefill));
  return (
    <>
      <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
        {first ? "Fazer o primeiro recibo" : "+ Novo recibo"}
      </button>
      <Modal open={open} onOpenChange={setOpen} title="Novo recibo" description="Recibo avulso, sem venda nem cobrança." wide>
        {open ? <ReceiptForm today={today} defaultText={defaultText} prefill={prefill} onDone={() => setOpen(false)} /> : null}
      </Modal>
    </>
  );
}
