"use client";

import { Plus, Search, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { saveQuoteAction } from "@/app/actions";
import { LINE_KINDS, LINE_LABEL, PAYMENT_KINDS, PAYMENT_LABEL, type LineKind, type PaymentKind } from "@/lib/quote";
import { cents, formatBRL, parseReais } from "@/lib/money";
import { maskMoney, maskPhone } from "@/lib/masks";
import { FormError } from "./dialog";
import { buttonClass, Field, inputClass, secondaryButtonClass, smallButtonClass } from "./ui";

export type QuoteCatalogItem = { id: string; name: string; description: string; priceCents: number; kind: string };
export type QuoteFormLine = { key: string; catalogItemId: string | null; description: string; includes: string; kind: LineKind; quantity: string; unit: string; removable: boolean };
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
const blankLine = (overrides: Partial<QuoteFormLine> = {}): QuoteFormLine => ({ key: `n${++counter}`, catalogItemId: null, description: "", includes: "", kind: "mao_de_obra", quantity: "1", unit: "", removable: false, ...overrides });

// Ponto de partida para quem faz instalação de ar-condicionado. Os preços ficam em branco: cada profissional cobra o seu.
export const airConditioningLines = (): QuoteFormLine[] => [
  blankLine({ description: "Instalação do aparelho split", includes: "Fixação das unidades interna e externa, vácuo, teste de funcionamento e limpeza do local.", kind: "mao_de_obra" }),
  blankLine({ description: "Material de instalação", includes: "Tubulação de cobre, isolante térmico, fita, cabo, mangueira de dreno, massa e buchas.", kind: "material" }),
  blankLine({ description: "Suporte reforçado para a unidade externa", includes: "Suporte de aço com parafusos de fixação.", kind: "material", removable: true }),
  blankLine({ description: "Retirada do aparelho antigo", includes: "Desmontagem e descarte do equipamento anterior.", kind: "outro", removable: true }),
];

const reaisText = (value: string) => {
  try {
    return value.trim() ? parseReais(value) : 0;
  } catch {
    return 0;
  }
};

export function QuoteForm({ clients, catalog = [], initial, quoteId, reissue = false }: { clients: { id: string; name: string }[]; catalog?: QuoteCatalogItem[]; initial: QuoteFormValues; quoteId?: string; reissue?: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const set = <K extends keyof QuoteFormValues>(key: K, value: QuoteFormValues[K]) => setValues((current) => ({ ...current, [key]: value }));
  const setLine = (key: string, patch: Partial<QuoteFormLine>) => set("lines", values.lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const [search, setSearch] = useState("");
  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (term ? catalog.filter((item) => item.name.toLowerCase().includes(term)) : catalog).slice(0, 6);
  }, [catalog, search]);
  // Item do cadastro entra com o preço e a descrição do cadastro. Escolher de novo soma uma unidade em vez de repetir a linha.
  const addFromCatalog = (item: QuoteCatalogItem) => {
    const existing = values.lines.find((line) => line.catalogItemId === item.id);
    if (existing) return setLine(existing.key, { quantity: String((Number(existing.quantity) || 0) + 1) });
    set("lines", [...values.lines, blankLine({ catalogItemId: item.id, description: item.name, includes: item.description.slice(0, 1000), kind: item.kind === "produto" ? "material" : "mao_de_obra", unit: formatBRL(cents(item.priceCents)).replace(/^R\$\s?/, "") })]);
  };
  const total = values.lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * reaisText(line.unit), 0);
  const submit = () =>
    start(async () => {
      setError("");
      const payload = { ...values, lines: values.lines.map(({ key: _key, ...line }) => line) };
      const result = await saveQuoteAction(payload, quoteId);
      if (!result.ok) return setError(result.error);
      router.push(`/orcamentos/${result.id}`);
    });
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <section className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2">
        <Field label="Cliente" hint={values.clientId ? "" : "Avulso: não precisa cadastrar. O cadastro nasce quando a pessoa aprovar."}>
          <select className={inputClass} value={values.clientId} onChange={(event) => set("clientId", event.target.value)}>
            <option value="">Avulso, ainda sem cadastro</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {client.name}
              </option>
            ))}
          </select>
        </Field>
        {values.clientId ? null : (
          <>
            <Field label="Quem é (opcional)" hint="Só para você achar na lista. Ex.: Maria do Instagram.">
              <input className={inputClass} maxLength={80} value={values.contactLabel} onChange={(event) => set("contactLabel", event.target.value)} />
            </Field>
            <Field label="WhatsApp (opcional)" hint="Se você já tem, o botão de enviar abre a conversa.">
              <input className={inputClass} inputMode="tel" autoComplete="off" value={values.contactPhone} onChange={(event) => set("contactPhone", maskPhone(event.target.value))} />
            </Field>
          </>
        )}
        <Field label="Válido até" hint="Depois disso o cliente não aprova mais.">
          <input type="date" className={inputClass} value={values.validUntil} onChange={(event) => set("validUntil", event.target.value)} required />
        </Field>
        <Field label="Serviço começa em">
          <input type="date" className={inputClass} value={values.serviceStart} onChange={(event) => set("serviceStart", event.target.value)} />
        </Field>
        <Field label="Serviço termina em" hint="É a data da entrega.">
          <input type="date" className={inputClass} value={values.serviceEnd} onChange={(event) => set("serviceEnd", event.target.value)} />
        </Field>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">O que está incluído</h2>
          {values.lines.length === 0 ? (
            <button type="button" className={smallButtonClass} onClick={() => set("lines", airConditioningLines())}>
              Usar modelo de ar-condicionado
            </button>
          ) : null}
        </div>
        <p className="text-sm text-slate-500">Escolha do seu cadastro ou descreva o item na hora. Marque “o cliente pode tirar” nos itens opcionais.</p>
        {catalog.length > 0 ? (
          <div className="space-y-2 rounded-lg border border-dashed border-slate-300 p-3">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input className={`${inputClass} pl-9`} placeholder="Buscar no seu cadastro de produtos e serviços" aria-label="Buscar no cadastro" value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
            {matches.length === 0 ? <p className="text-sm text-slate-500">Nada encontrado no cadastro.</p> : null}
            <ul className="space-y-1">
              {matches.map((item) => (
                <li key={item.id}>
                  <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-sm hover:bg-slate-50" onClick={() => addFromCatalog(item)}>
                    <span className="min-w-0 truncate font-medium text-slate-900">{item.name}</span>
                    <span className="shrink-0 tabular-nums text-slate-600">{formatBRL(cents(item.priceCents))}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {values.lines.map((line) => (
          <div key={line.key} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
              <input className={inputClass} placeholder="Ex.: Instalação do aparelho split" aria-label="Descrição do item" value={line.description} onChange={(event) => setLine(line.key, { description: event.target.value })} />
              <select className={inputClass} aria-label="Tipo do item" value={line.kind} onChange={(event) => setLine(line.key, { kind: event.target.value as LineKind })}>
                {LINE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {LINE_LABEL[kind]}
                  </option>
                ))}
              </select>
            </div>
            <textarea className={inputClass} rows={2} placeholder="O que inclui (cobre, fita, massa, teste…)" aria-label="O que o item inclui" value={line.includes} onChange={(event) => setLine(line.key, { includes: event.target.value })} />
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-sm text-slate-600">
                Qtd
                <input inputMode="numeric" className={`${inputClass} w-16`} value={line.quantity} onChange={(event) => setLine(line.key, { quantity: event.target.value.replace(/\D/g, "") })} />
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-600">
                Valor unitário
                <input inputMode="decimal" className={`${inputClass} w-32`} placeholder="0,00" value={line.unit} onChange={(event) => setLine(line.key, { unit: maskMoney(event.target.value) })} />
              </label>
              <label className="flex items-center gap-1.5 text-sm text-slate-600">
                <input type="checkbox" checked={line.removable} onChange={(event) => setLine(line.key, { removable: event.target.checked })} />O cliente pode tirar
              </label>
              <button type="button" className="ml-auto inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-rose-700 sm:min-h-0" onClick={() => set("lines", values.lines.filter((other) => other.key !== line.key))}>
                <Trash2 className="h-4 w-4" />
                Remover
              </button>
            </div>
          </div>
        ))}
        <button type="button" className={secondaryButtonClass} onClick={() => set("lines", [...values.lines, blankLine()])}>
          <Plus className="h-4 w-4" />
          Adicionar item
        </button>
        <p className="text-right text-base font-semibold tabular-nums text-slate-900">Total {formatBRL(cents(total))}</p>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Como o cliente paga</h2>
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
      </section>

      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={buttonClass} disabled={pending}>
          {pending ? "Salvando…" : reissue ? "Salvar e reenviar versão" : quoteId ? "Salvar alterações" : "Salvar orçamento"}
        </button>
      </div>
    </form>
  );
}
