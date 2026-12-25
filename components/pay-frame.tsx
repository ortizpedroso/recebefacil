import { Toaster } from "./toast";
import { SCOPE_POLICY } from "@/lib/transparency";

// Moldura das páginas públicas do cliente: a empresa no topo, o contato no rodapé.
export function PayFrame({ company, logoSrc, greeting, demo, showFees = true, children }: { company: { name: string; legalName?: string; documentLabel?: string; phone: string; email: string }; logoSrc: string | null; greeting: string; demo: boolean; showFees?: boolean; children: React.ReactNode }) {
  const contact = [company.phone, company.email].filter(Boolean).join(" · ");
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-4 px-4 py-8">
      <header className="space-y-1 rounded-xl bg-[#0A5C44] p-5 text-center text-white shadow-sm">
        {logoSrc ? (
          <img src={logoSrc} alt={company.name} className="mx-auto h-14 max-w-[10rem] rounded-lg object-contain" />
        ) : (
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#00E69A] text-lg font-bold text-[#0A5C44]">{company.name.charAt(0).toUpperCase()}</span>
        )}
        <h1 className="text-xl font-bold text-white">{company.name}</h1>
        <p className="text-sm text-white/80">{greeting}</p>
        <p className="text-[13px] font-semibold text-[#00E69A]">Compra segura · RecebeFácil Checkout</p>
        {demo ? <p className="text-sm font-semibold text-red-700">Demonstração. Não faça nenhum pagamento.</p> : null}
      </header>
      {children}
      <footer className="space-y-1 pt-2 text-center text-sm text-slate-600">
        <p>Vendido por {company.legalName || company.name}{company.documentLabel ? ` · ${company.documentLabel}` : ""}</p>
        <p>{contact || company.name}</p>
        {showFees ? <p className="text-[13px] text-slate-500">Você compra do lojista identificado acima, com pagamento e entrega acompanhados pela RecebeFácil. Na fatura do cartão pode aparecer ASAAS + nome do estabelecimento.</p> : null}
        <p className="text-[13px] text-slate-500">{SCOPE_POLICY.buyer}</p>
        <p className="text-[13px] text-slate-500">A nota fiscal desta compra é emitida pelo lojista que vendeu o produto/serviço. Suporte da compra: fale com o lojista pelo contato acima.</p>
      </footer>
      <Toaster />
    </main>
  );
}
