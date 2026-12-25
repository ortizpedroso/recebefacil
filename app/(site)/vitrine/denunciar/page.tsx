"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { submitReportAction } from "./actions";

function ReportForm() {
  const params = useSearchParams();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState(false);
  const input = "w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm";
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-5 px-5 py-10">
      <h1 className="text-3xl font-bold tracking-tight text-slate-900">Denunciar pirataria</h1>
      <p className="text-slate-600">
        Titular de direito autoral, marca ou licença: descreva a obra original e a prova. Denúncia completa
        gera protocolo na hora, triagem em até 1 dia útil e remoção cautelar da vitrine em até 24h úteis.
        O lojista tem 5 dias para apresentar licença; a decisão é fundamentada e cabe recurso julgado por outra pessoa.
        Falsa denúncia de má-fé também é infração.
      </p>
      {result?.ok ? (
        <p className="rounded-xl border border-teal-200 bg-teal-50 p-5 font-semibold text-teal-900">{result.text}</p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setPending(true);
            const data = new FormData(event.currentTarget);
            data.set("item", params.get("item") ?? "");
            const response = await submitReportAction(data);
            setPending(false);
            setResult(response.ok
              ? { ok: true, text: `Denúncia registrada. Protocolo ${response.protocol}. Guarde esse número.` }
              : { ok: false, text: response.error });
          }}
        >
          <label className="block text-sm font-semibold">Seu nome<input name="name" required className={input} /></label>
          <label className="block text-sm font-semibold">Seu e-mail<input name="email" type="email" required className={input} /></label>
          <label className="block text-sm font-semibold">Obra/produto original<textarea name="originalWork" required rows={3} className={input} placeholder="Título, autor, link oficial, registro…" /></label>
          <label className="block text-sm font-semibold">Prova de autoria ou licença<textarea name="evidence" required rows={4} className={input} placeholder="Links, registros, contratos, arquivos-fonte, comparação com o produto denunciado…" /></label>
          <label className="flex gap-2 text-sm text-slate-700">
            <input type="checkbox" name="goodFaith" value="sim" required />
            Declaro, de boa-fé e sob responsabilidade, que sou titular ou representante autorizado e que as informações são verdadeiras.
          </label>
          {result && !result.ok ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">{result.text}</p> : null}
          <button disabled={pending} className="rounded-lg bg-[#0A5C44] px-5 py-3 font-semibold text-white disabled:opacity-60" type="submit">
            {pending ? "Registrando…" : "Enviar denúncia"}
          </button>
        </form>
      )}
    </main>
  );
}

export default function DenunciarPage() {
  return <Suspense><ReportForm /></Suspense>;
}
