"use client";

import { Copy, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { duplicateReceiptAction } from "@/app/actions";
import { DeleteReceiptButton, EditReceiptDialog, type EditableReceipt } from "./edit-receipt";
import { Menu, MenuItem } from "./menu";
import { toast } from "./toast";

// Menu de três pontinhos de uma linha da lista de recibos: Editar, Duplicar e Excluir.
// Os diálogos ficam aqui fora do Menu, porque o menu se desmonta ao fechar.
export function ReceiptRowMenu({ receipt, defaultText }: { receipt: EditableReceipt; defaultText: string }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const [duplicating, setDuplicating] = useState(false);

  async function duplicate() {
    if (duplicating) return;
    setDuplicating(true);
    const result = await duplicateReceiptAction(receipt.id);
    setDuplicating(false);
    if (!result.ok) {
      toast(result.error);
      return;
    }
    toast("Recibo duplicado.");
    router.refresh();
  }

  return (
    <>
      <Menu label={`Mais opções do recibo de ${receipt.clientName}`} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" trigger={<MoreHorizontal className="h-4 w-4" />}>
        <MenuItem onSelect={() => setDialog("edit")}>
          <Pencil className="h-4 w-4" />
          Editar
        </MenuItem>
        <MenuItem onSelect={duplicate}>
          <Copy className="h-4 w-4" />
          Duplicar
        </MenuItem>
        <MenuItem danger onSelect={() => setDialog("delete")}>
          <Trash2 className="h-4 w-4" />
          Excluir
        </MenuItem>
      </Menu>
      <EditReceiptDialog receipt={receipt} defaultText={defaultText} open={dialog === "edit"} onOpenChange={(value) => !value && setDialog(null)} />
      <DeleteReceiptButton id={receipt.id} open={dialog === "delete"} onOpenChange={(value) => !value && setDialog(null)} />
    </>
  );
}