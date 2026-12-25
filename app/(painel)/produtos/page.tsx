import { asc, eq } from "drizzle-orm";
import { NewProductButton } from "@/components/product-dialog";
import { ProductCard } from "@/components/product-card";
import { Empty, Title } from "@/components/ui";
import { isCatalogKind, kindLabel, tracksStock } from "@/lib/labels";
import { photoIds } from "@/lib/receivables";
import { catalogItems } from "@/lib/schema";
import { requireSession } from "@/lib/session";

export default async function ProdutosPage() {
  const { db, org } = await requireSession();
  const [items, photos] = await Promise.all([
    db.select().from(catalogItems).where(eq(catalogItems.organizationId, org.id)).orderBy(asc(catalogItems.name)),
    photoIds(db, org.id),
  ]);
  const active = items.filter((item) => item.active).length;
  const bumpOptions = items.filter((item) => item.active && item.kind !== "mensalidade").map((item) => ({ id: item.id, name: item.name, priceCents: item.priceCents }));
  return (
    <div className="space-y-4">
      <Title hint={items.length === 0 ? "Nenhum item ainda." : `${active} ${active === 1 ? "item" : "itens"}${active < items.length ? `, ${items.length - active} inativo${items.length - active === 1 ? "" : "s"}` : ""}`} action={<NewProductButton bumpOptions={bumpOptions} />}>
        Produtos e serviços
      </Title>
      {items.length === 0 ? (
        <Empty title="Você ainda não cadastrou nada para vender" action={<NewProductButton first bumpOptions={bumpOptions} />}>
          Cadastre o que você vende, com foto e preço. Clique no item para copiar o link e mandar para o comprador.
        </Empty>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((item) => {
            const kind = isCatalogKind(item.kind) ? item.kind : "produto";
            return (
              <ProductCard
                key={item.id}
                product={{
                  id: item.id,
                  name: item.name,
                  kind,
                  description: item.description,
                  priceCents: item.priceCents,
                  category: item.category,
                  sku: item.sku,
                  stock: item.stockQuantity === null ? "" : String(item.stockQuantity),
                  maxInstallments: item.maxInstallments,
                  photoId: photos.get(item.id) ?? null,
                  active: item.active,
                  kindLabel: kindLabel(kind),
                  hasStock: tracksStock(kind),
                  stockQuantity: item.stockQuantity,
                  canLink: item.active && kind !== "mensalidade",
                  bumpItemId: item.bumpItemId,
                  digitalDeliveryUrl: item.digitalDeliveryUrl,
                  digitalDeliveryText: item.digitalDeliveryText,
                  format: item.format,
                  anchorPrice: item.anchorPriceCents === null ? "" : (item.anchorPriceCents / 100).toFixed(2).replace(".", ","),
                  guaranteeDays: item.guaranteeDays, upsellItemId: item.upsellItemId, downsellItemId: item.downsellItemId,
                  thankYouText: item.thankYouText,
                  thankYouUrl: item.thankYouUrl,
                  showcaseEnabled: item.showcaseEnabled,
                  affiliateCommissionPercent: item.affiliateCommissionBp ? String(item.affiliateCommissionBp / 100).replace(".", ",") : "",
                  affiliateApproval: item.affiliateApproval,
                  ownershipDeclared: item.ownershipDeclared,
                  showcaseTermsAccepted: Boolean(item.showcaseTermsAcceptedAt),
                  bumpOptions,
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
