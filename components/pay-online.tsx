"use client";

import { Barcode, CheckCircle2, CreditCard, QrCode } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { CheckoutView, PayMethod, StartPaymentResult } from "@/lib/asaas-checkout";
import { formatDateBR } from "@/lib/dates";
import { documentKind } from "@/lib/documents";
import { maskCpfOrCnpj } from "@/lib/masks";
import { CopyButton } from "./copy-button";
import { FormError } from "./dialog";
import { buttonClass, Field, inputClass, money, secondaryButtonClass } from "./ui";

type Method = PayMethod;
type Screen = { kind: "choose" } | { kind: "loading"; method: Method } | CheckoutView;

const POLL_MS = 4000;
// QR de cobrança com vencimento vale meses. Contagem regressiva só ajuda quando o fim está perto.
const DAY_SECONDS = 24 * 60 * 60;

// Pix e boleto aparecem aqui mesmo. O cartão é digitado só na fatura do Asaas, aberta numa aba nova. Esta aba fica esperando a confirmação.
export function PayOnline({
  valueCents,
  needsDocument = false,
  methods,
  start,
  isPaid,
  paidText,
  onPaid,
}: {
  valueCents: number;
  needsDocument?: boolean;
  methods: readonly Method[];
  start: (method: Method, document: string) => Promise<StartPaymentResult>;
  isPaid: () => Promise<boolean>;
  paidText: string;
  onPaid?: () => void;
}) {
  const [screen, setScreen] = useState<Screen>({ kind: "choose" });
  const [document, setDocument] = useState("");
  const [askDocument, setAskDocument] = useState(needsDocument);
  const [error, setError] = useState("");

  const choose = useCallback(
    async (method: Method) => {
      setError("");
      if (askDocument && !documentKind(document)) {
        setError("Informe um CPF ou CNPJ válido para gerar o pagamento.");
        return;
      }
      // O navegador só deixa abrir aba no próprio clique. Depois da espera pelo servidor, a aba seria bloqueada.
      const tab = method === "cartao" ? window.open("", "_blank") : null;
      setScreen({ kind: "loading", method });
      const result = await start(method, document);
      if (!result.ok) {
        tab?.close();
        if (result.needsDocument) setAskDocument(true);
        setError(result.error);
        setScreen({ kind: "choose" });
        return;
      }
      if (result.view.kind === "card") {
        if (!tab) {
          window.location.assign(result.view.url);
          return;
        }
        tab.opener = null;
        tab.location.href = result.view.url;
      }
      setScreen(result.view);
    },
    [askDocument, document, start],
  );
  const paid = useCallback(() => {
    setScreen({ kind: "paid" });
    onPaid?.();
  }, [onPaid]);

  if (screen.kind === "paid") return <Paid text={paidText} />;
  if (screen.kind === "pix") return <PixPanel isPaid={isPaid} view={screen} onNew={() => choose("pix")} onBack={() => setScreen({ kind: "choose" })} onPaid={paid} />;
  if (screen.kind === "boleto") return <BoletoPanel view={screen} onBack={() => setScreen({ kind: "choose" })} />;
  if (screen.kind === "card") return <CardPanel isPaid={isPaid} view={screen} onBack={() => setScreen({ kind: "choose" })} onPaid={paid} />;

  const busy = screen.kind === "loading";
  const options: { method: Method; label: string; hint: string; icon: typeof QrCode }[] = [
    { method: "pix", label: "Pix", hint: "Confirmação rápida", icon: QrCode },
    { method: "boleto", label: "Boleto", hint: "Compensa em 1 dia útil após o pagamento", icon: Barcode },
    { method: "cartao", label: "Cartão", hint: "Pagamento seguro numa aba nova; o cartão nunca passa por aqui", icon: CreditCard },
  ];
  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
      <h2 className="font-bold text-slate-900">Como pagar {money(valueCents)}</h2>
      {askDocument ? (
        <Field label="Seu CPF ou CNPJ" hint="o Asaas pede para gerar o pagamento">
          <input className={inputClass} inputMode="numeric" autoComplete="off" value={document} onChange={(event) => setDocument(maskCpfOrCnpj(event.target.value))} placeholder="000.000.000-00" />
        </Field>
      ) : null}
      <div className="grid gap-2">
        {options.filter((option) => methods.includes(option.method)).map(({ method, label, hint, icon: Icon }) => (
          <button
            key={method}
            type="button"
            disabled={busy}
            onClick={() => choose(method)}
            className={method === "pix" ? "flex items-center gap-3 rounded-xl rf-pix-pulse bg-[#00C853] px-4 py-3 text-left text-white hover:bg-[#00a846] disabled:cursor-wait disabled:opacity-60" : "flex items-center gap-3 rounded-xl border-[1.5px] border-[#E2E8F0] px-4 py-3 text-left hover:border-[#0A5C44] hover:bg-[#F4FBF7] disabled:cursor-wait disabled:opacity-60"}
          >
            <Icon className={`h-5 w-5 shrink-0 ${method === "pix" ? "text-white" : "text-[#0A5C44]"}`} />
            <span>
              <span className={`block font-semibold ${method === "pix" ? "text-white" : "text-slate-900"}`}>{screen.kind === "loading" && screen.method === method ? "Gerando..." : method === "pix" ? `Pagar ${money(valueCents)} no Pix` : label}</span>
              <span className={`block text-[13px] ${method === "pix" ? "text-white/85" : "text-slate-500"}`}>{hint}</span>
            </span>
          </button>
        ))}
      </div>
      <FormError message={error} />
    </section>
  );
}

function Paid({ text }: { text: string }) {
  return (
    <section role="status" className="space-y-1 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center text-emerald-800">
      <CheckCircle2 className="mx-auto h-8 w-8" />
      <p className="text-lg font-bold">Pagamento confirmado</p>
      <p className="text-sm">{text}</p>
    </section>
  );
}

function clock(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

function usePaidPolling(isPaid: () => Promise<boolean>, onPaid: () => void) {
  useEffect(() => {
    let stopped = false;
    const poll = async () => {
      try {
        if ((await isPaid()) && !stopped) onPaid();
      } catch {
        // sem rede por um instante: a próxima volta tenta de novo
      }
    };
    const timer = window.setInterval(poll, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [isPaid, onPaid]);
}

function PixPanel({ isPaid, view, onNew, onBack, onPaid }: { isPaid: () => Promise<boolean>; view: Extract<CheckoutView, { kind: "pix" }>; onNew: () => void; onBack: () => void; onPaid: () => void }) {
  const expiresAt = view.expiresAt ? Date.parse(view.expiresAt) : null;
  const [left, setLeft] = useState<number | null>(() => (expiresAt === null ? null : Math.max(0, Math.round((expiresAt - Date.now()) / 1000))));

  useEffect(() => {
    if (expiresAt === null) return;
    const tick = () => setLeft(Math.max(0, Math.round((expiresAt - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  usePaidPolling(isPaid, onPaid);

  const expired = left === 0;
  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 text-center shadow-sm">
      <h2 className="font-bold text-slate-900">Pague {money(view.valueCents)} com Pix</h2>
      {expired ? (
        <div className="space-y-2">
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Este QR Code venceu.</p>
          <button type="button" className={secondaryButtonClass} onClick={onNew}>
            Gerar um QR Code novo
          </button>
        </div>
      ) : (
        <>
          <CopyButton text={view.payload} className={`${buttonClass} w-full py-3 text-base`} doneMessage="Código Pix copiado">
            Copiar código Pix
          </CopyButton>
          <p className="text-sm text-slate-600">Abra o app do seu banco, escolha Pix copia e cola e cole o código. O valor já vai preenchido.</p>
          <details className="rounded-lg border border-slate-200 px-3 py-2 text-left">
            <summary className="cursor-pointer py-1.5 text-sm font-semibold text-slate-700">Pagar por outro celular com QR Code</summary>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`data:image/png;base64,${view.image}`} alt="QR Code do Pix" className="mx-auto mt-3 h-52 w-52 rounded-lg border border-slate-200 bg-white p-2" />
          </details>
          {left !== null && left < DAY_SECONDS ? <p className="text-sm font-semibold tabular-nums text-slate-700">Expira em {clock(left)}</p> : null}
          <p role="status" className="text-sm text-slate-500">Assim que o pagamento cair, esta tela avisa.</p>
        </>
      )}
      <button type="button" className="text-sm font-semibold text-teal-700 hover:underline" onClick={onBack}>
        Escolher outra forma de pagar
      </button>
    </section>
  );
}

function BoletoPanel({ view, onBack }: { view: Extract<CheckoutView, { kind: "boleto" }>; onBack: () => void }) {
  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
      <h2 className="font-bold text-slate-900">Boleto de {money(view.valueCents)}</h2>
      {view.dueOn ? <p className="text-sm text-slate-600">Vence em {formatDateBR(view.dueOn)}. A confirmação pode levar até 2 dias úteis.</p> : null}
      {view.identificationField ? (
        <div className="space-y-1.5">
          <p className="text-sm text-slate-600">Linha digitável:</p>
          <div className="flex gap-2">
            <input readOnly value={view.identificationField} aria-label="Linha digitável do boleto" className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800" />
            <CopyButton text={view.identificationField} className={secondaryButtonClass} doneMessage="Linha digitável copiada">
              Copiar
            </CopyButton>
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-600">A linha digitável ainda está sendo gerada. Abra o boleto em PDF para pagar.</p>
      )}
      {view.bankSlipUrl ? (
        <a href={view.bankSlipUrl} target="_blank" rel="noopener noreferrer" className={`${secondaryButtonClass} w-full`}>
          Abrir o boleto em PDF
        </a>
      ) : null}
      <button type="button" className="text-sm font-semibold text-teal-700 hover:underline" onClick={onBack}>
        Escolher outra forma de pagar
      </button>
    </section>
  );
}

function CardPanel({ isPaid, view, onBack, onPaid }: { isPaid: () => Promise<boolean>; view: Extract<CheckoutView, { kind: "card" }>; onBack: () => void; onPaid: () => void }) {
  usePaidPolling(isPaid, onPaid);
  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 text-center shadow-sm">
      <h2 className="font-bold text-slate-900">Pague {money(view.valueCents)} com cartão</h2>
      <p className="text-sm text-slate-600">Abrimos o site seguro do Asaas numa aba nova. Digite o cartão lá.</p>
      <a href={view.url} target="_blank" rel="noopener noreferrer" className={`${secondaryButtonClass} w-full`}>
        Abrir o pagamento de novo
      </a>
      <p role="status" className="text-sm text-slate-500">Assim que o pagamento for aprovado, esta tela avisa.</p>
      <button type="button" className="text-sm font-semibold text-teal-700 hover:underline" onClick={onBack}>
        Escolher outra forma de pagar
      </button>
    </section>
  );
}
