"use client";

import { useState, useTransition } from "react";
import { MessageCircle } from "lucide-react";
import { markReminderSentAction } from "@/app/actions";
import { whatsAppHref } from "@/lib/dates";
import { Card, smallPrimaryClass } from "./ui";
import { toast } from "./toast";

export type QueueRow = { chargeId: string; clientName: string; whatsapp: string; stage: string; label: string; message: string };

export function ReminderQueue({ items }: { items: QueueRow[] }) {
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();
  const pending = items.filter((item) => !sent.has(`${item.chargeId}:${item.stage}`));
  if (pending.length === 0) return null;
  return (
    <Card className="space-y-3">
      <div>
        <h2 className="font-bold text-slate-900">Cobrar hoje pelo WhatsApp</h2>
        <p className="text-sm text-slate-600">A mensagem já vai pronta, com o valor e o link de pagamento. Toque, confira e envie.</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {pending.map((item) => (
          <li key={`${item.chargeId}:${item.stage}`} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate font-medium text-slate-900">{item.clientName}</span>
              <span className="block text-xs text-slate-500">{item.label}</span>
            </span>
            <a
              href={whatsAppHref(item.whatsapp, item.message)}
              target="_blank"
              rel="noopener noreferrer"
              className={smallPrimaryClass}
              onClick={() => {
                const key = `${item.chargeId}:${item.stage}`;
                setSent((current) => new Set(current).add(key));
                startTransition(async () => {
                  const result = await markReminderSentAction(item.chargeId, item.stage);
                  if (!result.ok) {
                    toast(result.error);
                    setSent((current) => {
                      const next = new Set(current);
                      next.delete(key);
                      return next;
                    });
                  }
                });
              }}
            >
              <MessageCircle className="h-4 w-4" /> Enviar
            </a>
          </li>
        ))}
      </ul>
    </Card>
  );
}
