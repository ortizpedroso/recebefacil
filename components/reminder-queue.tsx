"use client";

import { useState, useTransition } from "react";
import { MessageCircle } from "lucide-react";
import { markReminderSentAction } from "@/app/actions";
import { whatsAppHref } from "@/lib/dates";
import { Card, smallButtonClass, smallPrimaryClass } from "./ui";
import { toast } from "./toast";

export type QueueRow = { chargeId: string; clientName: string; whatsapp: string; stage: string; label: string; message: string };

// A linha marcada continua na tela com Desfazer: se o WhatsApp não abriu, o lembrete não se perde.
export function ReminderQueue({ items }: { items: QueueRow[] }) {
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();
  if (items.length === 0) return null;
  const keyOf = (item: QueueRow) => `${item.chargeId}:${item.stage}`;
  const flip = (item: QueueRow, on: boolean) => {
    const key = keyOf(item);
    setSent((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
    startTransition(async () => {
      const result = await markReminderSentAction(item.chargeId, item.stage, on);
      if (!result.ok) {
        toast(result.error);
        setSent((current) => {
          const next = new Set(current);
          if (on) next.delete(key);
          else next.add(key);
          return next;
        });
      }
    });
  };
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="font-bold text-slate-900">Cobrar hoje pelo WhatsApp</h2>
        <p className="text-sm text-slate-600">A mensagem já vai pronta, com o valor e o link de pagamento. Toque, confira e envie.</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {items.map((item) => {
          const done = sent.has(keyOf(item));
          return (
            <li key={keyOf(item)} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className={`block truncate font-medium ${done ? "text-slate-500" : "text-slate-900"}`}>{item.clientName}</span>
                <span className="block text-xs text-slate-500">{done ? "Marcado como enviado" : item.label}</span>
              </span>
              {done ? (
                <button type="button" className={smallButtonClass} onClick={() => flip(item, false)}>
                  Desfazer
                </button>
              ) : (
                <a href={whatsAppHref(item.whatsapp, item.message)} target="_blank" rel="noopener noreferrer" className={smallPrimaryClass} data-send={item.message} onClick={() => flip(item, true)}>
                  <MessageCircle className="h-4 w-4" /> Enviar
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
