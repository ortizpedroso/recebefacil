import Link from "next/link";
import { notFound } from "next/navigation";
import { money, ProductPhoto } from "@/components/ui";
import { getDb } from "@/lib/db";
import { showcaseProduct } from "@/lib/marketplace-db";
import { PRODUCT_PREFIX } from "@/lib/pay-page";
import { signToken } from "@/lib/secret";
import { merchantDocumentLabel } from "@/lib/transparency";

export default async function VitrineProductPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = searchParams ? await searchParams : {};
  const ref = typeof query.ref === "string" ? query.ref : "";
  const found = await showcaseProduct(await getDb(), id);
  if (!found) notFound();
  const { item, org, photoIds } = found;
  const buyHref = `/pagar/${signToken(`${PRODUCT_PREFIX}${item.id}`)}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}`;
  return (
    <main className="mx-auto grid w-full max-w-5xl flex-1 gap-8 px-5 py-10 md:grid-cols-2">
      <div className="space-y-3">
        <ProductPhoto name={item.name} photoId={photoIds[0] ?? null} className="aspect-[4/3] w-full rounded-2xl text-5xl" />
        {photoIds.length > 1 ? (
          <div className="grid grid-cols-4 gap-2">
            {photoIds.slice(1, 5).map((photoId) => <ProductPhoto key={photoId} name={item.name} photoId={photoId} className="aspect-square w-full rounded-lg text-lg" />)}
          </div>
        ) : null}
      </div>
      <div className="space-y-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-teal-800">{item.category}</p>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">{item.name}</h1>
        <p className="whitespace-pre-line text-slate-700">{item.description}</p>
        <p className="text-3xl font-bold tabular-nums text-[#0A5C44]">{money(item.priceCents)}</p>
        <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
          <p><strong>Quem vende:</strong> {org.tradeName}{org.legalName ? ` (${org.legalName})` : ""} · {merchantDocumentLabel(org.document)}</p>
          <p><strong>Suporte do lojista:</strong> {org.email}{org.phone ? ` · ${org.phone}` : ""}</p>
          <p><strong>Garantia:</strong> {item.guaranteeDays} dias, conforme a política do lojista e a lei.</p>
          <p>Você compra do lojista identificado acima, com pagamento e entrega acompanhados pela RecebeFácil. Na fatura do cartão pode aparecer ASAAS + nome do estabelecimento.</p>
          <p>A nota fiscal desta compra é emitida pelo lojista que vendeu o produto/serviço.</p>
        </div>
        <Link href={buyHref} className="block rounded-xl bg-[#00C853] px-5 py-3.5 text-center font-bold text-white hover:brightness-95">
          Comprar agora
        </Link>
        <p className="text-sm text-slate-500">
          Afiliado ganha {(item.affiliateCommissionBp / 100).toFixed(0)}% do líquido após taxas, liberado após a janela de arrependimento.{" "}
          <Link className="font-semibold text-teal-800 underline" href="/entrar">Pedir afiliação</Link>
        </p>
        <p className="text-sm">
          <Link className="font-semibold text-rose-700 underline" href={`/vitrine/denunciar?item=${item.id}`}>
            Denunciar pirataria ou violação de direitos
          </Link>
        </p>
      </div>
    </main>
  );
}
