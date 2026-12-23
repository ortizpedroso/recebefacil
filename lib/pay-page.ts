import { and, eq } from "drizzle-orm";
import { isLinkCharge, payMethodsFor, type PayMethod } from "./asaas-checkout";
import { canReceiveOnlineNow, onlineAllowed } from "./billing";
import { todayIn } from "./dates";
import type { DB } from "./db";
import { documentKind } from "./documents";
import { chargeBadge, chargeTitle, type Badge } from "./labels";
import { linkSaleAvistaTotal } from "./ledger";
import { logoVersion } from "./logo";
import { lateCharges } from "./late";
import { cents, formatBRL } from "./money";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import { isIntegrated, loadPlatformSettings } from "./platform-settings";
import { catalogBumps, catalogImages, catalogItems, catalogOffers, charges, clients, contracts, memberContents, organizations, payments, quotes, recurrences, saleItems } from "./schema";
import { signToken, verifyToken } from "./secret";
import { merchantDocumentLabel } from "./transparency";
import { readShortCode, shortCode, type ShortTarget } from "./short-link";

// Mesma regra da página de pagamento: sem chave Pix e sem o Integrado ativo, o link mostra a cobrança mas não tem como pagar.
export async function linkPayable(db: DB, org: typeof organizations.$inferSelect): Promise<boolean> {
  if (org.pixKey.trim()) return true;
  return isIntegrated(org, await loadPlatformSettings(db)) && canReceiveOnlineNow(db, org);
}

export type PayPage = {
  company: { name: string; legalName: string; documentLabel: string; phone: string; email: string; pixKey: string; instructions: string; hasLogo: boolean };
  clientFirstName: string;
  // Qualquer visitante escreve na demonstração pública, então o link dela avisa que nada ali é cobrança de verdade.
  demo: boolean;
  title: string;
  dueOn: string;
  state: "open" | "paid" | "cancelled";
  badge: Badge;
  openCents: number;
  feeCents: number;
  totalCents: number;
  // Preenchido só quando o lojista recebe pelo Asaas e a plataforma está pronta: a página então oferece Pix, boleto e cartão.
  online: { needsDocument: boolean } | null;
  // Meios que a página oferece no pagamento online: Pix, boleto e cartão, também no link de produto.
  payMethods: readonly PayMethod[];
  items: { description: string; quantity: number; unitCents: number; photoId: string | null }[];
  // Entrega digital simples: só aparece depois do pagamento confirmado, nunca na cobrança aberta.
  delivery: { description: string; url: string; text: string; thankYouText: string; thankYouUrl: string }[];
  members: { product: string; contents: { title: string; url: string; text: string }[] }[];
  tracking: { metaPixelId: string; googleTagId: string; tiktokPixelId: string };
  purchaseEventId: string;
  upsell: import("./post-purchase").PostPurchaseOffer | null;
  downsell: import("./post-purchase").PostPurchaseOffer | null;
};

export function photoPath(photoId: string): string {
  return `/api/fotos/${photoId}?s=${signToken(`foto:${photoId}`)}`;
}

export function photoSignatureValid(photoId: string, signature: string | null): boolean {
  return signature !== null && verifyToken(signature) === `foto:${photoId}`;
}

// O link de produto assina "produto:" + id. Qualquer outro texto assinado é o id de uma cobrança.
export const PRODUCT_PREFIX = "produto:";

export function productIdOf(token: string): string | null {
  const payload = verifyToken(token);
  if (!payload?.startsWith(PRODUCT_PREFIX)) return null;
  return payload.slice(PRODUCT_PREFIX.length).split(":oferta:")[0] || null;
}
export function offerIdOf(token: string): string | null {
  const payload = verifyToken(token);
  if (!payload?.startsWith(PRODUCT_PREFIX)) return null;
  return payload.split(":oferta:")[1] || null;
}

// Imóvel não se paga pelo link: a página pede interesse e o vendedor fecha pelo fluxo normal.
export function isRealEstate(category: string): boolean {
  const plain = category.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
  return plain === "imovel" || plain === "imoveis";
}

// Produto que pode ter link: existe, está ativo e não é mensalidade (essa é cobrada em ciclos, não em venda única).
export async function findLinkProduct(db: DB, productId: string, organizationId?: string) {
  const [item] = await db
    .select()
    .from(catalogItems)
    .where(and(eq(catalogItems.id, productId), organizationId ? eq(catalogItems.organizationId, organizationId) : undefined));
  return item && item.active && item.kind !== "mensalidade" ? item : null;
}

// Só estoque exatamente zero esgota o produto. Sem controle de estoque (null), ele sempre está disponível.
export function inStock(stockQuantity: number | null): boolean {
  return stockQuantity !== 0;
}

export type ProductPage = {
  company: { name: string; legalName: string; documentLabel: string; phone: string; email: string; hasLogo: boolean };
  demo: boolean;
  product: { id: string; name: string; description: string; priceCents: number; anchorPriceCents: number | null; guaranteeDays: number; format: string; photoId: string | null; photoIds: string[]; maxInstallments: number; hasDigitalDelivery: boolean };
  bump: { id: string; name: string; description: string; priceCents: number } | null;
  bumps: { id: string; name: string; description: string; priceCents: number }[];
  offer: { id: string; name: string } | null;
  tracking: { metaPixelId: string; googleTagId: string; tiktokPixelId: string };
  // buy: formulário de compra. interest: formulário de interesse, sem pagamento.
  mode: "buy" | "interest";
  available: boolean;
};

export async function loadProductPage(db: DB, token: string): Promise<ProductPage | null> {
  const productId = productIdOf(token);
  if (!productId) return null;
  const item = await findLinkProduct(db, productId);
  if (!item) return null;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, item.organizationId));
  if (!org) return null;
  const photos = (await db.select({ id: catalogImages.id, sortOrder: catalogImages.sortOrder }).from(catalogImages).where(and(eq(catalogImages.organizationId, org.id), eq(catalogImages.catalogItemId, item.id)))).sort((a,b)=>a.sortOrder-b.sortOrder);
  const photo = photos[0];
  const mode = isRealEstate(item.category) ? "interest" : "buy";
  const offerId = offerIdOf(token);
  const [offerRow] = offerId ? await db.select().from(catalogOffers).where(and(eq(catalogOffers.id, offerId), eq(catalogOffers.organizationId, org.id), eq(catalogOffers.catalogItemId, item.id))) : [];
  const offer = offerRow && offerRow.active ? offerRow : null;
  if (offerId && !offer) return null;
  const bumpRows = mode === "buy" ? await db.select().from(catalogBumps).where(and(eq(catalogBumps.organizationId, org.id), eq(catalogBumps.catalogItemId, item.id))) : [];
  const bumpIds = [...new Set([...bumpRows.sort((a,b)=>a.sortOrder-b.sortOrder).map(r=>r.bumpItemId), ...(item.bumpItemId ? [item.bumpItemId] : [])])];
  const bumps = [];
  for (const id of bumpIds) { const b = await findLinkProduct(db, id, org.id); if (b && b.id !== item.id && inStock(b.stockQuantity)) bumps.push({ id: b.id, name: b.name, description: b.description, priceCents: b.priceCents }); }
  const bump = bumps[0] ?? null;
  return {
    company: { name: org.tradeName, legalName: org.legalName, documentLabel: merchantDocumentLabel(org.document), phone: org.phone, email: org.email, hasLogo: (await logoVersion(db, org.id)) !== null },
    demo: org.viewerKey === PUBLIC_DEMO_KEY,
    product: { id: item.id, name: offer ? `${item.name} — ${offer.name}` : item.name, description: item.description, priceCents: offer?.priceCents ?? item.priceCents, anchorPriceCents: offer?.anchorPriceCents ?? item.anchorPriceCents, guaranteeDays: item.guaranteeDays, format: item.format, photoId: photo?.id ?? null, photoIds: photos.map((p) => p.id), maxInstallments: offer?.maxInstallments ?? item.maxInstallments, hasDigitalDelivery: Boolean(item.digitalDeliveryUrl || item.digitalDeliveryText) },
    bump,
    bumps,
    offer: offer ? { id: offer.id, name: offer.name } : null,
    tracking: { metaPixelId: org.metaPixelId, googleTagId: org.googleTagId, tiktokPixelId: org.tiktokPixelId },
    mode,
    available: mode === "interest" || inStock(item.stockQuantity),
  };
}

// Endereço público: só o que está na assinatura chega ao banco. Nada de sessão nem de criar empresa.
export async function loadPayPage(db: DB, token: string): Promise<PayPage | null> {
  const chargeId = verifyToken(token);
  if (!chargeId || chargeId.startsWith(PRODUCT_PREFIX)) return null;
  const [charge] = await db.select().from(charges).where(eq(charges.id, chargeId));
  if (!charge) return null;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, charge.organizationId));
  const [client] = await db.select().from(clients).where(and(eq(clients.organizationId, charge.organizationId), eq(clients.id, charge.clientId)));
  if (!org || !client) return null;

  const today = todayIn(org.timezone);
  const badge = chargeBadge(charge, today);
  const state = charge.status === "cancelada" ? "cancelled" : badge.tone === "paid" ? "paid" : "open";
  const isLink = await isLinkCharge(db, charge);
  const online = state === "open" && isIntegrated(org, await loadPlatformSettings(db)) && (await onlineAllowed(db, org, charge)) ? { needsDocument: documentKind(client.document) === null } : null;
  // Venda do link não acumula multa nem juros: o checkout não cobra, então a página também não soma. O valor é sempre o da venda.
  // No pagamento online de uma venda parcelada ainda sem pagamento nem vínculo com o Asaas, o Pix (e o cartão) cobram o total à vista:
  // a página mostra esse total, o mesmo que o checkout vai cobrar, em vez da parcela 1.
  const avistaCents = state === "open" && isLink && online ? await linkSaleAvistaTotal(db, org.id, charge.id) : null;
  const openCents = state === "open" ? avistaCents ?? charge.amountCents - charge.paidCents : 0;
  const fee = state === "open" && !isLink ? lateCharges(openCents, charge.dueOn, today, org) : { fineCents: 0, interestCents: 0 };
  const feeCents = fee.fineCents + fee.interestCents;

  let items: PayPage["items"] = [];
  let delivery: PayPage["delivery"] = [];
  let members: PayPage["members"] = [];
  if (charge.saleId) {
    const rows = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, org.id), eq(saleItems.saleId, charge.saleId)));
    const photos = await db.select({ id: catalogImages.id, itemId: catalogImages.catalogItemId }).from(catalogImages).where(eq(catalogImages.organizationId, org.id));
    const photoOf = new Map(photos.map((photo) => [photo.itemId, photo.id]));
    items = rows.map((row) => ({ description: row.description, quantity: row.quantity, unitCents: row.unitCents, photoId: row.catalogItemId ? photoOf.get(row.catalogItemId) ?? null : null }));
    if (state === "paid") {
      const catalog = await db.select().from(catalogItems).where(eq(catalogItems.organizationId, org.id));
      const byId = new Map(catalog.map((item) => [item.id, item]));
      const { memberContentsForSale } = await import("./post-purchase");
      members = await memberContentsForSale(db, org.id, charge.saleId);
      delivery = rows.flatMap((row) => {
        const item = row.catalogItemId ? byId.get(row.catalogItemId) : undefined;
        return item && (item.digitalDeliveryUrl || item.digitalDeliveryText || item.thankYouText || item.thankYouUrl) ? [{ description: row.description, url: item.digitalDeliveryUrl, text: item.digitalDeliveryText, thankYouText: item.thankYouText, thankYouUrl: item.thankYouUrl }] : [];
      });
    }
  } else {
    const [contract] = charge.contractId ? await db.select().from(contracts).where(eq(contracts.id, charge.contractId)) : [];
    const [recurrence] = charge.recurrenceId ? await db.select().from(recurrences).where(eq(recurrences.id, charge.recurrenceId)) : [];
    const text = contract?.description ?? recurrence?.description;
    if (text) items = [{ description: text, quantity: 1, unitCents: charge.amountCents, photoId: null }];
  }

  return {
    company: { name: org.tradeName, legalName: org.legalName, documentLabel: merchantDocumentLabel(org.document), phone: org.phone, email: org.email, pixKey: org.pixKey, instructions: org.paymentInstructions, hasLogo: (await logoVersion(db, org.id)) !== null },
    clientFirstName: isLink ? "" : client.name.trim().split(/\s+/)[0] ?? "",
    demo: org.viewerKey === PUBLIC_DEMO_KEY,
    title: avistaCents !== null ? "À vista" : chargeTitle(charge),
    dueOn: charge.dueOn,
    state,
    badge,
    openCents,
    feeCents,
    totalCents: openCents + feeCents,
    online,
    payMethods: payMethodsFor(isLink),
    items,
    delivery,
    members,
    tracking: { metaPixelId: org.metaPixelId, googleTagId: org.googleTagId, tiktokPixelId: org.tiktokPixelId },
    purchaseEventId: state === "paid" ? `purchase:${(await db.select({ id: payments.id }).from(payments).where(and(eq(payments.organizationId, org.id), eq(payments.chargeId, charge.id))))[0]?.id ?? charge.id}` : "",
    upsell: state === "paid" ? await (await import("./post-purchase")).postPurchaseOffer(db, charge.id, "upsell") : null,
    downsell: state === "paid" ? await (await import("./post-purchase")).postPurchaseOffer(db, charge.id, "downsell") : null,
  };
}

// O link curto e o longo levam à mesma página: o curto vira o token assinado de sempre e o resto do código não muda.
export function tokenForShortCode(code: string): string | null {
  const target = readShortCode(code);
  if (!target) return null;
  return signToken(target.kind === "product" ? `${PRODUCT_PREFIX}${target.id}` : target.id);
}

function targetOfToken(token: string): ShortTarget | null {
  const payload = verifyToken(token);
  if (!payload) return null;
  return payload.startsWith(PRODUCT_PREFIX) ? { kind: "product", id: payload.slice(PRODUCT_PREFIX.length) } : { kind: "charge", id: payload };
}

export function shortCodeOfToken(token: string): string | null {
  const target = targetOfToken(token);
  return target ? shortCode(target) : null;
}

export async function organizationOfTarget(db: DB, target: ShortTarget): Promise<string | null> {
  if (target.kind === "product") return (await findLinkProduct(db, target.id))?.organizationId ?? null;
  if (target.kind === "quote") {
    const [quote] = await db.select({ organizationId: quotes.organizationId }).from(quotes).where(eq(quotes.id, target.id));
    return quote?.organizationId ?? null;
  }
  const [charge] = await db.select({ organizationId: charges.organizationId }).from(charges).where(eq(charges.id, target.id));
  return charge?.organizationId ?? null;
}

// O que a prévia do link mostra no WhatsApp. Sem nome de cliente: a prévia fica no chat de quem recebeu, mas não precisa dele.
export type ShareInfo = { company: string; description: string; code: string | null; hasLogo: boolean };

export async function loadShareInfo(db: DB, token: string): Promise<ShareInfo | null> {
  const target = targetOfToken(token);
  if (!target) return null;
  const organizationId = await organizationOfTarget(db, target);
  if (!organizationId) return null;
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
  if (!org) return null;
  const hasLogo = (await logoVersion(db, org.id)) !== null;
  const code = shortCode(target);
  if (target.kind === "product") {
    const item = await findLinkProduct(db, target.id);
    return { company: org.tradeName, description: item ? `${item.name} por ${formatBRL(cents(item.priceCents))}` : "Produto", code, hasLogo };
  }
  const [charge] = await db.select().from(charges).where(eq(charges.id, target.id));
  if (!charge) return null;
  const open = charge.amountCents - charge.paidCents;
  const description = charge.status === "cancelada" ? "Cobrança cancelada" : open <= 0 ? "Pagamento recebido. Obrigado!" : `${chargeTitle(charge)}, ${formatBRL(cents(open))}. Pague pelo link.`;
  return { company: org.tradeName, description, code, hasLogo };
}
