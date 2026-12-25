"use client";

import { Eye, Link2 } from "lucide-react";
import { useState } from "react";
import { productLinkAction } from "@/app/actions";
import { type CatalogKind } from "@/lib/labels";
import { copyText } from "./copy-button";
import { FormError, Modal } from "./dialog";
import { ProductMenu, type BumpOption } from "./product-dialog";
import { toast } from "./toast";
import { buttonClass, money, ProductPhoto, secondaryButtonClass } from "./ui";

export type ProductCardData = {
  id: string;
  name: string;
  kind: CatalogKind;
  description: string;
  priceCents: number;
  category: string;
  sku: string;
  stock: string;
  maxInstallments: number;
  photoId: string | null;
  active: boolean;
  kindLabel: string;
  hasStock: boolean;
  stockQuantity: number | null;
  canLink: boolean;
  bumpItemId?: string;
  digitalDeliveryUrl?: string;
  digitalDeliveryText?: string;
  format?: string;
  anchorPrice?: string;
  guaranteeDays?: number;
  thankYouText?: string;
  thankYouUrl?: string;
  upsellItemId?: string;
  downsellItemId?: string;
  showcaseEnabled?: boolean;
  affiliateCommissionPercent?: string;
  affiliateApproval?: string;
  ownershipDeclared?: boolean;
  showcaseTermsAccepted?: boolean;
  bumpOptions?: BumpOption[];
};

export function ProductCard({ product }: { product: ProductCardData }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const run = async (view: boolean) => {
    setPending(true);
    const result = await productLinkAction(product.id);
    setPending(false);
    if (!result.ok) {
      toast(result.error);
      return;
    }
    if (view) {
      window.open(result.url, "_blank", "noopener");
      return;
    }
    toast((await copyText(result.url)) ? "Link de venda copiado." : "Não deu para copiar o link.");
  };
  return (
    <>
      <article className={`relative flex flex-col rounded-xl border border-[#E2E8F0] bg-white shadow-sm ${product.active ? "" : "opacity-60"}`}>
        <button type="button" onClick={() => setOpen(true)} className="block overflow-hidden rounded-t-xl text-left" tabIndex={-1} aria-hidden="true">
          <ProductPhoto name={product.name} photoId={product.photoId} />
        </button>
        <div className="absolute right-2 top-2">
          <ProductMenu
            bumpOptions={product.bumpOptions}
            active={product.active}
            product={{ id: product.id, name: product.name, kind: product.kind, description: product.description, price: centsText(product.priceCents), category: product.category, sku: product.sku, stock: product.stock, maxInstallments: product.maxInstallments, bumpItemId: product.bumpItemId, digitalDeliveryUrl: product.digitalDeliveryUrl, digitalDeliveryText: product.digitalDeliveryText, format: product.format, anchorPrice: product.anchorPrice, guaranteeDays: product.guaranteeDays, thankYouText: product.thankYouText, thankYouUrl: product.thankYouUrl, upsellItemId: product.upsellItemId, downsellItemId: product.downsellItemId, showcaseEnabled: product.showcaseEnabled, affiliateCommissionPercent: product.affiliateCommissionPercent, affiliateApproval: product.affiliateApproval, ownershipDeclared: product.ownershipDeclared, showcaseTermsAccepted: product.showcaseTermsAccepted, photoId: product.photoId }}
          />
        </div>
        <div className="flex flex-col gap-0.5 px-3 py-2.5">
          <button type="button" onClick={() => setOpen(true)} className="truncate text-left font-semibold text-slate-900">
            {product.name}
          </button>
          <span className="text-sm font-semibold tabular-nums text-slate-900">{money(product.priceCents)}</span>
          <span className="text-[13px] text-slate-500">
            {product.kindLabel}
            {product.hasStock && product.stockQuantity !== null ? ` · ${product.stockQuantity} em estoque` : ""}
            {product.active ? "" : " · Inativo"}
          </span>
        </div>
        {product.canLink ? (
          <div className="flex flex-col border-t border-[#E2E8F0] lg:flex-row">
            <button type="button" onClick={() => run(false)} disabled={pending} className="flex flex-1 items-center justify-center gap-1.5 px-2 py-2 text-sm font-semibold text-[#1D4ED8] hover:bg-blue-50 disabled:opacity-60">
              <Link2 className="h-4 w-4" />
              Copiar link
            </button>
            <button type="button" onClick={() => run(true)} disabled={pending} className="flex flex-1 items-center justify-center gap-1.5 border-t border-[#E2E8F0] px-2 py-2 lg:border-l lg:border-t-0 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60">
              <Eye className="h-4 w-4" />
              Ver página
            </button>
          </div>
        ) : null}
      </article>
      <ProductView product={product} open={open} onOpenChange={setOpen} />
    </>
  );
}

function centsText(cents: number): string {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
}

function ProductView({ product, open, onOpenChange }: { product: ProductCardData; open: boolean; onOpenChange: (value: boolean) => void }) {
  const [error, setError] = useState("");
  const view = async () => {
    setError("");
    const result = await productLinkAction(product.id);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.open(result.url, "_blank", "noopener");
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={product.name} wide>
      <div className="space-y-4">
        <ProductPhoto name={product.name} photoId={product.photoId} className="h-44 w-full text-4xl" />
        <div>
          <p className="text-2xl font-semibold tabular-nums text-slate-900">{money(product.priceCents)}</p>
          <p className="mt-1 text-sm text-slate-500">
            {product.kindLabel}
            {product.category ? ` · ${product.category}` : ""}
          </p>
          {product.description ? <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{product.description}</p> : null}
        </div>
        <FormError message={error} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={view}>
            Ver página do comprador
          </button>
          <a href={`/produtos/${product.id}/membros`} className={secondaryButtonClass}>Gerenciar membros</a>
        </div>
      </div>
    </Modal>
  );
}
