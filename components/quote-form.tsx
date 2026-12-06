"use client";

import { Check, Copy, Minus, Plus, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { submitQuoteAction } from "@/app/actions";
import { LINE_KINDS, LINE_LABEL, PAYMENT_KINDS, PAYMENT_LABEL, type LineKind, type PaymentKind } from "@/lib/quote";
import { cents, formatBRL, parseReais } from "@/lib/money";
import { maskMoney, maskPhone } from "@/lib/masks";
import { FormError } from "./dialog";
import { buttonClass, Field, inputClass, secondaryButtonClass, smallButtonClass } from "./ui";

export type QuoteCatalogItem = { id: string; name: string; description: string; priceCents: number; kind: string };
export type QuoteFormLine = { key: string; catalogItemId: string | null; description: string; includes: string; kind: LineKind; quantity: string; unit: string; removable: boolean; saveToCatalog?: boolean };
export type QuoteFormValues = {
  clientId: string;
  contactLabel: string;
  contactPhone: string;
  quotedOn: string;
  validUntil: string;
  serviceStart: string;
  serviceEnd: string;
  paymentKind: PaymentKind;
  notIncluded: string;
  notes: string;
  lines: QuoteFormLine[];
};

let counter = 0;
const blankLine = (overrides: Partial<QuoteFormLine> = {}): QuoteFormLine => ({ key: `n${++counter}`, catalogItemId: null, description: "", includes: "", kind: "mao_de_obra", quantity: "1", unit: "", removable: true, ...overrides });

// Ponto de partida para quem faz instalação de ar-condicionado. Os preços ficam em branco: cada profissional cobra o seu.
export const airConditioningLines = (): QuoteFormLine[] => [
  blankLine({ description: "Instalação do aparelho split", includes: "Fixação das unidades interna e externa, vácuo, teste de funcionamento e limpeza do local.", kind: "mao_de_obra" }),
  blankLine({ description: "Material de instalação", includes: "Tubulação de cobre, isolante térmico, fita, cabo, mangueira de dreno, massa e buchas.", kind: "material" }),
  blankLine({ description: "Suporte reforçado para a unidade externa", includes: "Suporte de aço com parafusos de fixação.", kind: "material" }),
  blankLine({ description: "Retirada do aparelho antigo", includes: "Desmontagem e descarte do equipamento anterior.", kind: "outro" }),
];

const reaisText = (value: string) => {
  try {
    return value.trim() ? parseReais(value) : 0;
  } catch {
    return 0;
  }
};

type Sent = { id: string; link: string; whatsappUrl: string | null; sent: boolean; sendError: string | null };
type Person = { id: string; name: string; phone?: string };

export function QuoteForm({ clients, catalog = [], initial, quoteId, reissue = false }: { clients: Person[]; catalog?: QuoteCatalogItem[]; initial: QuoteFormValues; quoteId?: string; reissue?: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Sent | null>(null);
  const [copied, setCopied] = useState(false);
  const [saveNew, setSaveNew] = useState(false);
  const [fresh, setFresh] = useState({ name: "", price: "" });
  const [pending, start] = useTransition();
  const set = <K extends keyof QuoteFormValues>(key: K, value: QuoteFormValues[K]) => setValues((current) => ({ ...current, [key]: value }));
  const setLine = (key: string, patch: Partial<QuoteFormLine>) => setValues((current) => ({ ...current, lines: current.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)) }));
  const person = clients.find((client) => client.id === values.clientId);
  const phoneDigits = (person?.phone ?? values.contactPhone).replace(/\D/g, "");
  const canOpenWhatsApp = phoneDigits.length >= 10;
  const fromCatalog = (id: string) => values.lines.find((line) => line.catalogItemId === id);
  // Tocar no cartão adiciona com o preço do cadastro. Tocar de novo soma uma unidade.
  const tapItem = (item: QuoteCatalogItem) => {
    const existing = fromCatalog(item.id);
    if (existing) return setLine(existing.key, { quantity: String((Number(existing.quantity) || 0) + 1) });
    set("lines", [...values.lines, blankLine({ catalogItemId: item.id, description: item.name, includes: item.description.slice(0, 1000), kind: item.kind === "produto" ? "material" : "mao_de_obra", unit: formatBRL(cents(item.priceCents)).replace(/^R\$\s?/, "") })]);
  };
  const step = (line: QuoteFormLine, delta: number) => {
    const next = (Number(line.quantity) || 0) + delta;
    if (next < 1) return set("lines", values.lines.filter((other) => other.key !== line.key));
    setLine(line.key, { quantity: String(next) });
  };
  const addFresh = () => {
    if (!fresh.name.trim()) return;
    set("lines", [...values.lines, blankLine({ description: fresh.name.trim(), unit: fresh.price, saveToCatalog: saveNew })]);
    setFresh({ name: "", price: "" });
  };
  const total = values.lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * reaisText(line.unit), 0);
  const submit = (mode: "send" | "draft") => {
    // O navegador só deixa abrir o WhatsApp se a aba nascer no toque. Abre vazia agora e aponta para a conversa quando o servidor responder.
    const tab = mode === "send" && canOpenWhatsApp ? window.open("", "_blank") : null;
    start(async () => {
      setError("");
      const payload = { ...values, lines: values.lines.map(({ key: _key, ...line }) => line) };
      const result = await submitQuoteAction(payload, mode, quoteId);
      if (!result.ok) {
        tab?.close();
        return setError(result.error);
      }
      if (mode === "draft" || !result.sent) {
        tab?.close();
        if (mode === "draft") return router.push(`/orcamentos/${result.id}`);
        return setError(`O orçamento foi salvo como rascunho, mas não foi enviado. ${result.sendError ?? ""}`.trim());
      }
      if (tab && result.whatsappUrl) tab.location.href = result.whatsappUrl;
      else tab?.close();
      setDone({ id: result.id, link: result.link, whatsappUrl: result.whatsappUrl, sent: result.sent, sendError: result.sendError });
    });
  };
  const copy = async (link: string) => {
    await navigator.clipboard?.writeText(link).catch(() => {});
    setCopied(true);
  };

  if (done)
    return (
      <section className="space-y-4 rounded-xl border border-teal-200 bg-teal-50 p-5 text-center">
        <Check className="mx-auto h-10 w-10 rounded-full bg-teal-700 p-2 text-white" />
        <h2 className="text-lg font-semibold text-slate-900">Orçamento pronto</h2>
        <p className="text-sm text-slate-600">{done.whatsappUrl ? "A conversa do WhatsApp abriu em outra aba. Se não abriu, toque no botão abaixo." : "Copie o link e mande pelo canal que preferir."}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          {done.whatsappUrl ? (
            <a className={buttonClass} href={done.whatsappUrl} target="_blank" rel="noreferrer">
              <Send className="h-4 w-4" />
              Abrir WhatsApp
            </a>
          ) : null}
          <button type="button" className={done.whatsappUrl ? secondaryButtonClass : buttonClass} onClick={() => copy(done.link)}>
            <Copy className="h-4 w-4" />
            {copied ? "Link copiado" : "Copiar link"}
          </button>
          <Link className={secondaryButtonClass} href={`/orcamentos/${done.id}`}>
            Ver orçamento
          </Link>
        </div>
      </section>
    );

  const sendLabel = canOpenWhatsApp ? (reissue ? "Reenviar pelo WhatsApp" : "Enviar pelo WhatsApp") : reissue ? "Reenviar e copiar link" : "Gerar link do orçamento";
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit("send");
      }}
    >
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Para quem</h2>
        {clients.length > 0 ? (
          <select className={inputClass} aria-label="Cliente cadastrado" value={values.clientId} onChange={(event) => set("clientId", event.target.value)}>
            <option value="">Outra pessoa, sem cadastro</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        ) : null}
        {values.clientId ? null : (
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="WhatsApp">
              <input className={inputClass} inputMode="tel" autoComplete="off" placeholder="(11) 90000-0000" value={values.contactPhone} onChange={(event) => set("contactPhone", maskPhone(event.target.value))} />
            </Field>
            <Field label="Nome (opcional)">
              <input className={inputClass} maxLength={80} placeholder="Ex.: Maria do Instagram" value={values.contactLabel} onChange={(event) => set("contactLabel", event.target.value)} />
            </Field>
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">O que vai no orçamento</h2>
          {values.lines.length === 0 ? (
            <button type="button" className={smallButtonClass} onClick={() => set("lines", airConditioningLines())}>
              Modelo de ar-condicionado
            </button>
          ) : null}
        </div>
        {catalog.length > 0 ? (
          <details className="rounded-lg border border-slate-200 p-2">
            <summary className="cursor-pointer py-1 text-sm font-medium text-slate-700">Escolher do meu cadastro ({catalog.length})</summary>
            <div className="mt-2 flex flex-wrap gap-2" aria-label="Seu cadastro">
              {catalog.map((item) => {
                const picked = fromCatalog(item.id);
                return (
                  <button key={item.id} type="button" onClick={() => tapItem(item)} className={`min-h-14 min-w-36 rounded-lg border p-2 text-left text-sm ${picked ? "border-teal-700 bg-teal-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                    <span className="block truncate font-medium text-slate-900">{picked ? `${picked.quantity}× ` : ""}{item.name}</span>
                    <span className="block tabular-nums text-slate-600">{formatBRL(cents(item.priceCents))}</span>
                  </button>
                );
              })}
            </div>
          </details>
        ) : null}
        {values.lines.map((line) => (
          <div key={line.key} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-2">
              <input className={`${inputClass} min-w-0 flex-1`} placeholder="Nome do item" aria-label="Nome do item" value={line.description} onChange={(event) => setLine(line.key, { description: event.target.value })} />
              <button type="button" aria-label="Remover item" className="inline-flex min-h-11 min-w-11 items-center justify-center text-rose-700" onClick={() => set("lines", values.lines.filter((other) => other.key !== line.key))}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Menos uma unidade" className={`${smallButtonClass} min-h-11 min-w-11 justify-center`} onClick={() => step(line, -1)}>
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-8 text-center tabular-nums" aria-label="Quantidade">{line.quantity}</span>
                <button type="button" aria-label="Mais uma unidade" className={`${smallButtonClass} min-h-11 min-w-11 justify-center`} onClick={() => step(line, 1)}>
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <label className="flex items-center gap-1.5 text-sm text-slate-600">
                R$
                <input inputMode="decimal" className={`${inputClass} w-28`} placeholder="0,00" aria-label="Valor unitário" value={line.unit} onChange={(event) => setLine(line.key, { unit: maskMoney(event.target.value) })} />
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-600">
                <input type="checkbox" checked={line.removable} onChange={(event) => setLine(line.key, { removable: event.target.checked })} />O cliente pode tirar
              </label>
            </div>
            <details className="text-sm text-slate-600">
              <summary className="cursor-pointer py-1">Detalhes do item</summary>
              <div className="mt-2 space-y-2">
                <textarea className={inputClass} rows={2} placeholder="O que inclui (cobre, fita, massa, teste…)" aria-label="O que o item inclui" value={line.includes} onChange={(event) => setLine(line.key, { includes: event.target.value })} />
                <select className={inputClass} aria-label="Tipo do item" value={line.kind} onChange={(event) => setLine(line.key, { kind: event.target.value as LineKind })}>
                  {LINE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {LINE_LABEL[kind]}
                    </option>
                  ))}
                </select>
              </div>
            </details>
          </div>
        ))}
        <div className="space-y-2 rounded-lg border border-dashed border-slate-300 p-3">
          <p className="text-sm font-medium text-slate-700">Item novo</p>
          <input className={inputClass} placeholder="Nome do item" aria-label="Nome do item novo" value={fresh.name} onChange={(event) => setFresh({ ...fresh, name: event.target.value })} />
          <div className="flex gap-2">
            <input inputMode="decimal" className={`${inputClass} min-w-0 flex-1`} placeholder="Valor" aria-label="Valor do item novo" value={fresh.price} onChange={(event) => setFresh({ ...fresh, price: maskMoney(event.target.value) })} />
            <button type="button" className={secondaryButtonClass} onClick={addFresh} disabled={!fresh.name.trim()}>
              Adicionar
            </button>
          </div>
          <label className="flex items-center gap-1.5 text-sm text-slate-600">
            <input type="checkbox" checked={saveNew} onChange={(event) => setSaveNew(event.target.checked)} />
            Guardar no meu cadastro
          </label>
        </div>
        <p className="text-right text-base font-semibold tabular-nums text-slate-900">Total {formatBRL(cents(total))}</p>
      </section>

      <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <summary className="cursor-pointer text-base font-semibold text-slate-900">Ajustar detalhes</summary>
        <div className="mt-3 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Válido até" hint="Depois disso o cliente não aprova mais.">
              <input type="date" className={inputClass} value={values.validUntil} onChange={(event) => set("validUntil", event.target.value)} required />
            </Field>
            <Field label="Serviço começa em">
              <input type="date" className={inputClass} value={values.serviceStart} onChange={(event) => set("serviceStart", event.target.value)} />
            </Field>
            <Field label="Serviço termina em" hint="É a data da entrega.">
              <input type="date" className={inputClass} value={values.serviceEnd} onChange={(event) => set("serviceEnd", event.target.value)} />
            </Field>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {PAYMENT_KINDS.map((kind) => (
              <label key={kind} className={`cursor-pointer rounded-lg border p-3 text-sm ${values.paymentKind === kind ? "border-teal-700 bg-teal-50" : "border-slate-200"}`}>
                <input type="radio" name="paymentKind" className="mr-2" checked={values.paymentKind === kind} onChange={() => set("paymentKind", kind)} />
                {PAYMENT_LABEL[kind]}
              </label>
            ))}
          </div>
          <Field label="O que não está incluído" hint="Evita surpresa na hora do serviço.">
            <textarea className={inputClass} rows={2} placeholder="Ex.: obra civil, ponto elétrico novo" value={values.notIncluded} onChange={(event) => set("notIncluded", event.target.value)} />
          </Field>
          <Field label="Observações">
            <textarea className={inputClass} rows={2} value={values.notes} onChange={(event) => set("notes", event.target.value)} />
          </Field>
        </div>
      </details>

      <FormError message={error} />
      <div className="sticky bottom-[4.25rem] z-20 -mx-1 md:bottom-0 flex flex-col gap-2 bg-white/90 p-2 backdrop-blur sm:flex-row">
        <button type="submit" className={`${buttonClass} min-h-12 flex-1 justify-center`} disabled={pending || values.lines.length === 0}>
          <Send className="h-4 w-4" />
          {pending ? "Enviando…" : sendLabel}
        </button>
        {reissue ? null : (
          <button type="button" className={secondaryButtonClass} disabled={pending || values.lines.length === 0} onClick={() => submit("draft")}>
            Salvar rascunho
          </button>
        )}
      </div>
    </form>
  );
}
