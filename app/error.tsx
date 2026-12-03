"use client";

import { useEffect } from "react";

// Uma aba aberta antes de um deploy chama ações que o servidor novo já não conhece. Recarregar resolve.
const OUTDATED_PAGE = /Server Action .* was not found|Failed to find Server Action/;

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const outdated = OUTDATED_PAGE.test(error.message);
  useEffect(() => {
    if (outdated) return;
    void fetch("/api/erros", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: error.message, digest: error.digest }),
    });
  }, [error, outdated]);
  if (outdated) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-8">
        <h1 className="text-xl font-semibold">O RecebeFácil foi atualizado</h1>
        <p className="text-sm text-[#64748B]">Esta página é da versão anterior. Recarregue para continuar de onde parou.</p>
        <button className="rounded-lg bg-teal-700 px-4 py-2 text-sm text-white" onClick={() => window.location.reload()} type="button">Recarregar a página</button>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-lg space-y-3 p-8">
      <h1 className="text-xl font-semibold">Algo quebrou nesta tela</h1>
      <p className="text-sm text-[#64748B]">Já anotamos o problema. Tente de novo em instantes.</p>
      <button className="rounded-lg bg-teal-700 px-4 py-2 text-sm text-white" onClick={() => reset()} type="button">Tentar de novo</button>
    </div>
  );
}
