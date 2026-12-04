import { and, eq } from "drizzle-orm";
import { isLinkCharge, payMethodsFor, type PayMethod } from "./asaas-checkout";
import { canReceiveOnlineNow, onlineAllowed } from "./billing";
import { todayIn } from "./dates";
import type { DB } from "./db";
import { documentKind } from "./documents";
import { chargeBadge, chargeTitle, type Badge } from "./labels";
import { linkSaleAvistaTotal } from "./ledger";
import { lateCharges } from "./late";
import { PUBLIC_DEMO_KEY } from "./onboarding";
import { isIntegrated, loadPlatformSettings } from "./platform-settings";
import { catalogImages, catalogItems, charges, clients, contracts, organizations, recurrences, saleItems } from "./schema";
import { signToken, verifyToken } from "./secret";

// Mesma regra da página de pagamento: sem chave Pix e sem o Integrado ativo, o link mostra a cobrança mas não tem como pagar.
export async function linkPayable(db: DB, org: typeof organizations.$inferSelect): Promise<boolean> {
  if (org.pixKey.trim()) return true;
  return isIntegrated(org, await loadPlatformSettings(db)) && canReceiveOnlineNow(db, org);
}

export type PayPage = {
  company: { name: string; phone: string; email: string; pixKey: string; instructions: string };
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
  // Meios que a página oferece no pagamento online. Venda do link de produto não tem boleto.
  payMethods: readonly PayMethod[];
  items: { description: string; quantity: number; unitCents: number; photoId: string | null }[];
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
  return payload?.startsWith(PRODUCT_PREFIX) ? payload.slice(PRODUCT_PREFIX.length) : null;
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
  company: { name: string; phone: string; email: string };
  demo: boolean;
  product: { name: string; description: string; priceCents: number; photoId: string | null; maxInstallments: number };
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
  const [photo] = await db.select({ id: catalogImages.id }).from(catalogImages).where(and(eq(catalogImages.organizationId, org.id), eq(catalogImages.catalogItemId, item.id)));
  const mode = isRealEstate(item.category) ? "interest" : "buy";
  return {
    company: { name: org.tradeName, phone: org.phone, email: org.email },
    demo: org.viewerKey === PUBLIC_DEMO_KEY,
    product: { name: item.name, description: item.description, priceCents: item.priceCents, photoId: photo?.id ?? null, maxInstallments: item.maxInstallments },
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
  if (charge.saleId) {
    const rows = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, org.id), eq(saleItems.saleId, charge.saleId)));
    const photos = await db.select({ id: catalogImages.id, itemId: catalogImages.catalogItemId }).from(catalogImages).where(eq(catalogImages.organizationId, org.id));
    const photoOf = new Map(photos.map((photo) => [photo.itemId, photo.id]));
    items = rows.map((row) => ({ description: row.description, quantity: row.quantity, unitCents: row.unitCents, photoId: row.catalogItemId ? photoOf.get(row.catalogItemId) ?? null : null }));
  } else {
    const [contract] = charge.contractId ? await db.select().from(contracts).where(eq(contracts.id, charge.contractId)) : [];
    const [recurrence] = charge.recurrenceId ? await db.select().from(recurrences).where(eq(recurrences.id, charge.recurrenceId)) : [];
    const text = contract?.description ?? recurrence?.description;
    if (text) items = [{ description: text, quantity: 1, unitCents: charge.amountCents, photoId: null }];
  }

  return {
    company: { name: org.tradeName, phone: org.phone, email: org.email, pixKey: org.pixKey, instructions: org.paymentInstructions },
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
  };
}
