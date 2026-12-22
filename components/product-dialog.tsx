"use client";

import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { productLinkAction, saveCatalogAction, toggleCatalogAction } from "@/app/actions";
import { CATEGORIES, categoryById, categoryIdOf, kindLabel, tracksStock, type CatalogKind, type CategoryId } from "@/lib/labels";
import { quoteFees } from "@/lib/fees";
import { maskMoney } from "@/lib/masks";
import { MAX_PHOTO_BYTES } from "@/lib/photo-limits";
import { copyText } from "./copy-button";
import { FormError, Modal } from "./dialog";
import { Menu, MenuItem } from "./menu";
import { toast } from "./toast";
import { buttonClass, Field, inputClass, ProductPhoto, secondaryButtonClass } from "./ui";

export type ProductData = {
  id: string;
  name: string;
  kind: CatalogKind;
  description: string;
  price: string;
  category: string;
  sku: string;
  stock: string;
  maxInstallments: number;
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
  photoId: string | null;
};

export type BumpOption = { id: string; name: string; priceCents: number };

// À vista (1) e "Até N parcelas" (2 a 12), o mesmo intervalo que o servidor aceita.
const INSTALLMENT_OPTIONS = Array.from({ length: 12 }, (_, index) => index + 1);

export function ProductForm({ product, bumpOptions = [], onDone }: { product?: ProductData; bumpOptions?: BumpOption[]; onDone: () => void }) {
  const router = useRouter();
  const [categoria, setCategoria] = useState<CategoryId>(product ? categoryIdOf(product.kind, product.category) : "produto");
  const kind = categoryById(categoria).kind;
  const category = categoryById(categoria).category;
  const [price, setPrice] = useState(product?.price ?? "");
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const priceCents = Number(price.replace(/\D/g, "")) || 0;
  const pixQuote = priceCents > 0 ? quoteFees({ grossCents: priceCents, method: "pix" }) : null;
  const cardQuote = priceCents > 0 ? quoteFees({ grossCents: priceCents, method: "cartao" }) : null;
  const reais = (value: number) => (value / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return (
    <form
      className="space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        setError("");
        setPending(true);
        const data = new FormData(event.currentTarget);
        if (product) data.set("id", product.id);
        const result = await saveCatalogAction(data);
        setPending(false);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        toast(product ? "Alterações salvas." : "Produto salvo.");
        onDone();
        router.refresh();
      }}
    >
      <div className="flex items-center gap-3">
        <span className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-slate-200">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" className="h-20 w-20 object-cover" />
          ) : (
            <ProductPhoto name={product?.name || "Novo"} photoId={product?.photoId} className="h-20 w-20 text-xl" />
          )}
        </span>
        <Field label="Foto" hint="JPG, PNG ou WebP, até 1 MB">
          <input
            name="photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-slate-800"
            onChange={(event) => {
              const file = event.target.files?.[0];
              setError("");
              if (!file) {
                setPreview(null);
                return;
              }
              if (file.size > MAX_PHOTO_BYTES) {
                setError("A foto passa de 1 MB. Escolha uma foto menor.");
                event.target.value = "";
                setPreview(null);
                return;
              }
              setPreview(URL.createObjectURL(file));
            }}
          />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome">
          <input name="name" className={inputClass} placeholder="Ex.: Corte feminino" defaultValue={product?.name} required autoComplete="off" />
        </Field>
        <Field label="Preço" hint="venda mínima de R$ 19,90">
          <input name="price" className={inputClass} inputMode="numeric" placeholder="0,00" value={price} onChange={(event) => setPrice(maskMoney(event.target.value))} required />
        </Field>
      </div>
      <Field label="Categoria" hint="O que você está vendendo">
        <select name="categoria" className={inputClass} value={categoria} onChange={(event) => setCategoria(event.target.value as CategoryId)}>
          {CATEGORIES.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </Field>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="category" value={category} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tipo">
          <select name="format" className={inputClass} defaultValue={product?.format || (kind === "mensalidade" ? "assinatura" : kind === "servico" ? "servico" : "fisico")}>
            <option value="fisico">Produto físico</option>
            <option value="digital">Produto digital</option>
            <option value="servico">Serviço</option>
            <option value="assinatura">Assinatura</option>
          </select>
        </Field>
        <Field label="Preço de referência" hint="de/por, opcional">
          <input name="anchorPrice" className={inputClass} inputMode="numeric" placeholder="0,00" defaultValue={product?.anchorPrice} />
        </Field>
        <Field label="Garantia (dias)">
          <input name="guaranteeDays" className={inputClass} inputMode="numeric" min={0} max={365} defaultValue={product?.guaranteeDays ?? 7} />
        </Field>
      </div>
      <Field label="Descrição" hint="opcional">
        <textarea name="description" className={inputClass} rows={2} defaultValue={product?.description} placeholder="Ex.: Corte feminino com lavagem e secagem." />
      </Field>
      {pixQuote && cardQuote ? (
        <p className="rounded-lg bg-[#F4FBF7] px-3 py-2 text-sm text-[#0A5C44]">
          Você recebe <strong>{reais(pixQuote.netCents)}</strong> no Pix, na hora · <strong>{reais(cardQuote.netCents)}</strong> no cartão à vista, em 32 dias. Taxa aberta, sem reserva escondida.
        </p>
      ) : null}
      <Field label="Parcelamento" hint="no link de venda, parcela mínima de R$ 10,00">
        <select name="maxInstallments" className={inputClass} defaultValue={String(product?.maxInstallments ?? 1)}>
          {INSTALLMENT_OPTIONS.map((count) => (
            <option key={count} value={count}>
              {count === 1 ? "À vista" : `Até ${count} parcelas`}
            </option>
          ))}
        </select>
      </Field>
      <details className="rounded-lg border border-slate-200">
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-700">Checkout: item extra e entrega digital</summary>
        <div className="space-y-3 border-t border-slate-100 p-3">
          <Field label="Item extra opcional" hint="aparece desmarcado no checkout, sem pegadinha">
            <select name="bumpItemId" className={inputClass} defaultValue={product?.bumpItemId ?? ""}>
              <option value="">Nenhum</option>
              {bumpOptions.filter((option) => option.id !== product?.id).map((option) => (
                <option key={option.id} value={option.id}>{option.name} · {reais(option.priceCents)}</option>
              ))}
            </select>
          </Field>
          <Field label="Itens extras (vários)" hint="marque os que aparecem desmarcados no checkout">
            <span className="space-y-1">{bumpOptions.filter(o=>o.id!==product?.id).map(o=>(<label key={o.id} className="flex gap-2 text-sm"><input type="checkbox" name="bumpItemIds" value={o.id} />{o.name} · {reais(o.priceCents)}</label>))}</span>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nova oferta" hint="nome, ex.: Acesso anual"><input name="offerName" className={inputClass} /></Field>
            <Field label="Preço da oferta"><input name="offerPrice" className={inputClass} inputMode="decimal" placeholder="197,00" /></Field>
            <Field label="Cupom" hint="código, ex.: BEMVINDO10"><input name="couponCode" className={inputClass} /></Field>
            <Field label="Desconto do cupom"><span className="flex gap-2"><select name="couponKind" className={inputClass}><option value="percentual">%</option><option value="fixo">R$</option></select><input name="couponValue" className={inputClass} inputMode="decimal" placeholder="10" /></span></Field>
            <Field label="Cupom válido até"><input name="couponValidUntil" type="date" className={inputClass} /></Field>
            <Field label="Limite de usos do cupom"><input name="couponMaxUses" type="number" min={1} className={inputClass} placeholder="sem limite" /></Field>
            <Field label="Pixel Meta"><input name="metaPixelId" className={inputClass} /></Field>
            <Field label="Google Tag"><input name="googleTagId" className={inputClass} /></Field>
            <Field label="Pixel TikTok"><input name="tiktokPixelId" className={inputClass} /></Field>
            <Field label="Webhook de venda" hint="https, recebe pagamento confirmado assinado"><input name="saleWebhookUrl" type="url" className={inputClass} placeholder="https://..." /></Field>
            <Field label="Segredo do webhook" hint="fica cifrado, não aparece de novo"><input name="saleWebhookSecret" type="password" className={inputClass} autoComplete="new-password" /></Field>
          </div>
          <Field label="Link de entrega" hint="PDF, curso ou mentoria; libera só depois de pagar">
            <input name="digitalDeliveryUrl" className={inputClass} type="url" placeholder="https://..." defaultValue={product?.digitalDeliveryUrl} />
          </Field>
          <Field label="Mensagem de obrigado" hint="aparece após o pagamento">
            <textarea name="thankYouText" className={inputClass} rows={2} maxLength={1000} defaultValue={product?.thankYouText} placeholder="Ex.: obrigado pela compra! Seu acesso está abaixo." />
          </Field>
          <Field label="Link da página de obrigado" hint="opcional">
            <input name="thankYouUrl" className={inputClass} type="url" placeholder="https://..." defaultValue={product?.thankYouUrl} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Upsell após pagamento" hint="oferta opcional, aceite claro">
              <select name="upsellItemId" className={inputClass} defaultValue={product?.upsellItemId ?? ""}><option value="">Nenhum</option>{bumpOptions.filter(o=>o.id!==product?.id).map(o=>(<option key={o.id} value={o.id}>{o.name} · {reais(o.priceCents)}</option>))}</select>
            </Field>
            <Field label="Downsell se recusar" hint="segunda oferta opcional">
              <select name="downsellItemId" className={inputClass} defaultValue={product?.downsellItemId ?? ""}><option value="">Nenhum</option>{bumpOptions.filter(o=>o.id!==product?.id).map(o=>(<option key={o.id} value={o.id}>{o.name} · {reais(o.priceCents)}</option>))}</select>
            </Field>
            <Field label="Membros: título do conteúdo" hint="PDF/link, libera após pagar"><input name="memberTitle" className={inputClass} placeholder="Ex.: Módulo 1" /></Field>
            <Field label="Membros: link do conteúdo"><input name="memberUrl" className={inputClass} type="url" placeholder="https://..." /></Field>
          </div>
          <Field label="Membros: texto do conteúdo" hint="opcional"><textarea name="memberText" className={inputClass} rows={2} maxLength={1000} /></Field>
          <Field label="Instruções de entrega" hint="opcional">
            <textarea name="digitalDeliveryText" className={inputClass} rows={2} maxLength={1000} defaultValue={product?.digitalDeliveryText} placeholder="Ex.: use o mesmo e-mail da compra para entrar." />
          </Field>
        </div>
      </details>
      <details className="rounded-lg border border-slate-200">
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-700">Mais opções (categoria, código, estoque)</summary>
        <div className="grid gap-3 border-t border-slate-100 p-3 sm:grid-cols-2">
          <Field label="Código" hint="opcional">
            <input name="sku" className={inputClass} defaultValue={product?.sku} />
          </Field>
          {tracksStock(kind) ? (
            <Field label="Estoque" hint="quantas unidades você tem">
              <input name="stock" className={inputClass} inputMode="numeric" placeholder="0" defaultValue={product?.stock} />
            </Field>
          ) : (
            <p className="self-end text-sm text-slate-500 sm:col-span-2">{kindLabel(kind)} não tem estoque para contar.</p>
          )}
        </div>
      </details>
      <div className="rounded-xl border border-[#E2E8F0] bg-slate-50 p-3 text-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Pré-visualização do checkout</p>
        <p className="mt-1 font-bold text-slate-900">{product?.name || "Seu produto"}</p>
        <p className="tabular-nums text-slate-600">{priceCents > 0 ? reais(priceCents) : "Preço a definir"} · Pix, boleto e cartão</p>
      </div>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className={secondaryButtonClass} onClick={onDone}>
          Cancelar
        </button>
        <button type="submit" className={buttonClass} disabled={pending}>
          {pending ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </form>
  );
}

export function NewProductButton({ first = false, bumpOptions = [] }: { first?: boolean; bumpOptions?: BumpOption[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={buttonClass} onClick={() => setOpen(true)}>
        {first ? "Cadastrar o primeiro produto" : "+ Novo"}
      </button>
      <Modal open={open} onOpenChange={setOpen} title="Novo produto ou serviço" wide>
        {open ? <ProductForm bumpOptions={bumpOptions} onDone={() => setOpen(false)} /> : null}
      </Modal>
    </>
  );
}

export function ProductMenu({ product, active, bumpOptions = [] }: { product: ProductData; active: boolean; bumpOptions?: BumpOption[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Menu label={`Mais opções de ${product.name}`} className="rounded-lg bg-white/90 p-1.5 text-slate-600 shadow-sm hover:bg-white" trigger={<MoreHorizontal className="h-4 w-4" />}>
        <MenuItem onSelect={() => setEditing(true)}>Editar</MenuItem>
        {active && product.kind !== "mensalidade" ? (
          <MenuItem
            onSelect={async () => {
              const result = await productLinkAction(product.id);
              if (!result.ok) {
                toast(result.error);
                return;
              }
              toast((await copyText(result.url)) ? "Link de venda copiado." : "Não deu para copiar o link.");
            }}
          >
            Copiar link
          </MenuItem>
        ) : null}
        <MenuItem
          onSelect={async () => {
            const result = await toggleCatalogAction(product.id, !active);
            if (!result.ok) {
              toast(result.error);
              return;
            }
            toast(active ? "Produto pausado. Ele não aparece mais nas vendas." : "Produto reativado.");
            router.refresh();
          }}
        >
          {active ? "Pausar" : "Reativar"}
        </MenuItem>
      </Menu>
      <Modal open={editing} onOpenChange={setEditing} title="Editar produto ou serviço" wide>
        {editing ? <ProductForm product={product} bumpOptions={bumpOptions} onDone={() => setEditing(false)} /> : null}
      </Modal>
    </>
  );
}
