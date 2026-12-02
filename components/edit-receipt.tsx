"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Pencil } from "lucide-react";
import { deleteReceiptAction, updateReceiptAction } from "@/app/actions";
import { maskCpfOrCnpj, maskMoney } from "@/lib/masks";
import { ConfirmAction } from "./confirm-action";
import { FormError, Modal } from "./dialog";
import { toast } from "./toast";
import { buttonClass, Field, inputClass, secondaryButtonClass } from "./ui";

export type EditableReceipt = { id: string; clientName: string; clientDocument: string; amountCents: number; description: string; paidOn: string; text: string };

function EditForm({ receipt, defaultText, onDone }: { receipt: EditableReceipt; defaultText: string; onDone: () => void }) {
  const router = useRouter();
  const [form, setForm] = useState({
    clientName: receipt.clientName,
    clientDocument: receipt.clientDocument,
    amount: maskMoney(String(receipt.amountCents)),
    description: receipt.description,
    // Recibo sem texto próprio usa o padrão da empresa: mostra esse texto para a pessoa poder ajustá-lo.
    text: receipt.text.trim() ? receipt.text : defaultText,
    paidOn: receipt.paidOn,
  });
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
        const result = await updateReceiptAction(receipt.id, form);
        if (!result.ok) {
          setPending(false);
          setError(result.error);
          return;
        }
        toast("Recibo alterado.");
        onDone();
        router.refresh();
      }}
    >
      <Field label="Nome do cliente">
        <input className={inputClass} value={form.clientName} onChange={(event) => set("clientName", event.target.value)} required maxLength={120} autoComplete="off" autoFocus />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="CPF/CNPJ" hint="opcional">
          <input className={inputClass} inputMode="numeric" value={form.clientDocument} onChange={(event) => set("clientDocument", maskCpfOrCnpj(event.target.value))} autoComplete="off" />
        </Field>
        <Field label="Valor">
          <input className={inputClass} inputMode="numeric" placeholder="0,00" value={form.amount} onChange={(event) => set("amount", maskMoney(event.target.value))} required />
        </Field>
      </div>
      <Field label="Referente a">
        <textarea className={inputClass} rows={3} value={form.description} onChange={(event) => set("description", event.target.value)} required maxLength={500} />
      </Field>
      <Field label="Data">
        <input className={inputClass} type="date" value={form.paidOn} onChange={(event) => set("paidOn", event.target.value)} required />
      </Field>
      <Field label="Texto" hint="as lacunas {cliente}, {documento}, {valor}, {valor_extenso}, {referente}, {data} e {cidade} são preenchidas sozinhas">
        <textarea className={inputClass} rows={5} placeholder="Deixe vazio para usar o texto padrão." value={form.text} onChange={(event) => set("text", event.target.value)} maxLength={1000} />
      </Field>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className={secondaryButtonClass} onClick={onDone}>
          Cancelar
        </button>
        <button type="submit" className={buttonClass} disabled={pending}>
          {pending ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </form>
  );
}

// Modal de edição controlado por quem usa: o botão da página do recibo e o menu da lista abrem o mesmo.
export function EditReceiptDialog({ receipt, defaultText, open, onOpenChange }: { receipt: EditableReceipt; defaultText: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Editar recibo" description="O número do recibo continua o mesmo." wide>
      {open ? <EditForm receipt={receipt} defaultText={defaultText} onDone={() => onOpenChange(false)} /> : null}
    </Modal>
  );
}

export function EditReceiptButton({ receipt, defaultText }: { receipt: EditableReceipt; defaultText: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={secondaryButtonClass} onClick={() => setOpen(true)}>
        <Pencil className="h-4 w-4" />
        Editar
      </button>
      <EditReceiptDialog receipt={receipt} defaultText={defaultText} open={open} onOpenChange={setOpen} />
    </>
  );
}

type DeleteProps = { id: string; open?: boolean; onOpenChange?: (open: boolean) => void };

export function DeleteReceiptButton({ id, open, onOpenChange }: DeleteProps) {
  const router = useRouter();
  return (
    <ConfirmAction
      label="Excluir"
      confirmLabel="Excluir recibo"
      message="Este recibo será apagado e o número dele deixa de existir. Isso não pode ser desfeito."
      danger
      className={secondaryButtonClass + " !text-rose-700 hover:!bg-rose-50"}
      open={open}
      onOpenChange={onOpenChange}
      action={async () => {
        const result = await deleteReceiptAction(id);
        if (result.ok) {
          toast("Recibo excluído.");
          router.push("/recibos");
        }
        return result;
      }}
    />
  );
}