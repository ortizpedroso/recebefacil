import type { Metadata } from "next";
import Link from "next/link";
import { money, ProductPhoto } from "@/components/ui";
import { getDb } from "@/lib/db";
import { listShowcase } from "@/lib/marketplace-db";

export const metadata: Metadata = {
  title: "Vitrine RecebeFácil — produtos de lojistas identificados",
  description: "Produtos que o lojista escolheu mostrar na vitrine, com lojista identificado, garantia e compra acompanhada pela RecebeFácil.",
  alternates: { canonical: "/vitrine" },
};

export default async function VitrinePage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const query = searchParams ? await searchParams : {};
  const q = typeof query.q === "string" ? query.q : "";
  const category = typeof query.categoria === "string" ? query.categoria : "";
  const all = await listShowcase(await getDb());
  const categories = [...new Set(all.map(({ item }) => item.category).filter(Boolean))].sort();
  const items = await listShowcase(await getDb(), { q, category });
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-5 py-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">Vitrine RecebeFácil</h1>
        <p className="max-w-3xl text-slate-600">
          Só entra aqui o produto que o lojista escolheu mostrar. Você compra do lojista identificado,
          com pagamento e entrega acompanhados pela RecebeFácil. Produto, suporte, garantia e nota são do lojista.
        </p>
      </div>
      <form className="flex flex-wrap gap-2" action="/vitrine">
        <input name="q" defaultValue={q} placeholder="Buscar produto, categoria ou lojista" className="min-w-64 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
        <select name="categoria" defaultValue={category} className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm">
          <option value="">Todas as categorias</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button className="rounded-lg bg-[#0A5C44] px-4 py-2.5 text-sm font-semibold text-white" type="submit">Buscar</button>
      </form>
      {items.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-slate-600">
          Nenhum produto na vitrine com esse filtro ainda. Lojista: ligue “Mostrar na vitrine e aceitar afiliados” no cadastro do produto.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          {items.map(({ item, org, photoId }) => (
            <Link key={item.id} href={`/vitrine/${item.id}`} className="rf-card overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm hover:shadow">
              <ProductPhoto name={item.name} photoId={photoId} />
              <span className="block space-y-1 p-3">
                <span className="block truncate font-semibold text-slate-900">{item.name}</span>
                <span className="block text-sm text-slate-500">{org.tradeName} · {item.category}</span>
                <span className="block font-bold tabular-nums text-[#0A5C44]">{money(item.priceCents)}</span>
                <span className="block text-xs text-slate-500">Comissão de afiliado: {(item.affiliateCommissionBp / 100).toFixed(0)}% do líquido</span>
              </span>
            </Link>
          ))}
        </div>
      )}
      <p className="text-sm text-slate-500">
        Quer divulgar e ganhar comissão? Entre na sua conta e peça afiliação em Vitrine e afiliados.{" "}
        <Link className="font-semibold text-teal-800 underline" href="/legal/vitrine">Termos de vitrine e anti-pirataria</Link>
      </p>
    </main>
  );
}
