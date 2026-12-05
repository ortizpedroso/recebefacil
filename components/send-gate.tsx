"use client";

import Link from "next/link";
import { useState } from "react";
import { copyText } from "./copy-button";
import { Modal } from "./dialog";
import { toast } from "./toast";
import { buttonClass, secondaryButtonClass } from "./ui";

const ACK_KEY = "rf-envio-sem-pagamento";

function acknowledged() {
  try {
    return sessionStorage.getItem(ACK_KEY) === "1";
  } catch {
    return false;
  }
}

// Todo botão que manda o link de pagamento leva data-send com o link. Se a empresa ainda não tem como receber pelo link,
// o primeiro envio da sessão para aqui. "Enviar mesmo assim" repete o clique original.
export function SendGate({ payable, children }: { payable: boolean; children: React.ReactNode }) {
  const [held, setHeld] = useState<HTMLElement | null>(null);
  const proceed = async () => {
    try {
      sessionStorage.setItem(ACK_KEY, "1");
    } catch {}
    const element = held;
    setHeld(null);
    if (!element) return;
    if (element.isConnected) element.click();
    else toast((await copyText(element.dataset.send ?? "")) ? "Link copiado" : "Não deu para copiar o link.");
  };
  return (
    <div
      className="contents"
      onClickCapture={(event) => {
        if (payable || held) return;
        const target = (event.target as HTMLElement).closest<HTMLElement>("[data-send]");
        if (!target || acknowledged()) return;
        event.preventDefault();
        event.stopPropagation();
        setHeld(target);
      }}
    >
      {children}
      <Modal open={held !== null} onOpenChange={(open) => !open && setHeld(null)} title="Seu cliente ainda não tem como pagar por este link" description="O link mostra a cobrança, mas sem Pix, boleto ou cartão para pagar.">
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Escolha como quer receber. No Integrado, o cliente paga por Pix, boleto ou cartão e a baixa é automática. Vale para todos os links, inclusive os que você já mandou.</p>
          <div className="grid gap-2">
            <Link href="/recebimentos" className={buttonClass} onClick={() => setHeld(null)}>
              Ativar o Integrado (recomendado)
            </Link>
            <Link href="/recebimentos#pix" className={secondaryButtonClass} onClick={() => setHeld(null)}>
              Cadastrar minha chave Pix
            </Link>
            <button type="button" className="min-h-11 text-sm font-semibold text-slate-500 underline hover:text-slate-700" onClick={proceed}>
              Enviar mesmo assim
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
