import { and, eq } from "drizzle-orm";
import { todayIn } from "./dates";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { createSale } from "./ledger";
import { MIN_SALE_CENTS } from "./fees";
import { cents } from "./money";
import { findLinkProduct, inStock } from "./pay-page";
import { catalogItems, charges, memberContents, organizations, saleItems, sales } from "./schema";
import { signToken } from "./secret";

// Fatia 3 pós-compra: upsell/downsell 1 clique e membros simples.
// Aceite é explícito e cria NOVA venda/cobrança vinculada à original (split normal
// do checkout); nada é cobrado sem o comprador confirmar o total na tela.
export type PostPurchaseOffer = { stage: "upsell" | "downsell"; itemId: string; name: string; description: string; priceCents: number; guaranteeDays: number };
export type MemberContent = { title: string; url: string; text: string; kind: string };

async function paidSale(db: DB, chargeId: string) {
  const [charge] = await db.select().from(charges).where(eq(charges.id, chargeId));
  if (!charge?.saleId || charge.paidCents < charge.amountCents || charge.status === "cancelada") return null;
  const [sale] = await db.select().from(sales).where(and(eq(sales.organizationId, charge.organizationId), eq(sales.id, charge.saleId)));
  return sale ? { charge, sale } : null;
}

export async function postPurchaseOffer(db: DB, chargeId: string, stage: "upsell" | "downsell"): Promise<PostPurchaseOffer | null> {
  const found = await paidSale(db, chargeId);
  if (!found) return null;
  const items = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, found.charge.organizationId), eq(saleItems.saleId, found.sale.id)));
  for (const row of items) {
    if (!row.catalogItemId) continue;
    const [product] = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, found.charge.organizationId), eq(catalogItems.id, row.catalogItemId)));
    const targetId = stage === "upsell" ? product?.upsellItemId : product?.downsellItemId;
    if (!targetId) continue;
    // Não oferece de novo o que já foi comprado nesta venda ou numa filha dela.
    if (items.some((i) => i.catalogItemId === targetId)) continue;
    const children = await db.select().from(sales).where(and(eq(sales.organizationId, found.charge.organizationId), eq(sales.parentSaleId, found.sale.id)));
    let already = false;
    for (const child of children) {
      const childItems = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, found.charge.organizationId), eq(saleItems.saleId, child.id)));
      if (childItems.some((i) => i.catalogItemId === targetId)) already = true;
    }
    if (already) continue;
    const target = await findLinkProduct(db, targetId, found.charge.organizationId);
    if (target && target.priceCents >= MIN_SALE_CENTS && inStock(target.stockQuantity)) return { stage, itemId: target.id, name: target.name, description: target.description, priceCents: target.priceCents, guaranteeDays: target.guaranteeDays };
  }
  return null;
}

export async function acceptPostPurchase(db: DB, chargeId: string, stage: "upsell" | "downsell", now = new Date()): Promise<{ chargeToken: string }> {
  const found = await paidSale(db, chargeId);
  if (!found) throw new DomainError("Esta oferta só aparece depois do pagamento confirmado.");
  const offer = await postPurchaseOffer(db, chargeId, stage);
  if (!offer) throw new DomainError("Esta oferta não está mais disponível.");
  const [org] = await db.select().from(organizations).where(eq(organizations.id, found.charge.organizationId));
  if (!org) throw new DomainError("Loja não encontrada.");
  const today = todayIn(org.timezone, now);
  const saleId = await createSale(db, org.id, {
    clientId: found.sale.clientId, soldOn: today, discountCents: cents(0), notes: stage === "upsell" ? "Upsell 1 clique" : "Downsell 1 clique",
    mode: "avista", entryCents: cents(0), installmentCount: 1, firstDue: today, periodicity: "mensal", method: "Pix",
    makeContract: false, source: "link",
    items: [{ catalogItemId: offer.itemId, description: offer.name, kind: "produto", quantity: 1, unitCents: cents(offer.priceCents) }],
  } as Parameters<typeof createSale>[2]);
  await db.update(sales).set({ parentSaleId: found.sale.id }).where(and(eq(sales.organizationId, org.id), eq(sales.id, saleId)));
  const [charge] = await db.select({ id: charges.id }).from(charges).where(and(eq(charges.organizationId, org.id), eq(charges.saleId, saleId), eq(charges.number, 1)));
  if (!charge) throw new DomainError("A cobrança da oferta não foi criada.");
  return { chargeToken: signToken(charge.id) };
}

// Membros simples: conteúdos (PDF/link/texto) do produto, só para quem pagou.
export async function memberContentsForSale(db: DB, organizationId: string, saleId: string, today = new Date().toISOString().slice(0, 10)): Promise<{ product: string; contents: MemberContent[] }[]> {
  const [sale] = await db.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
  const items = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, organizationId), eq(saleItems.saleId, saleId)));
  const out: { product: string; contents: MemberContent[] }[] = [];
  for (const item of items) {
    if (!item.catalogItemId) continue;
    const rows = await db.select().from(memberContents).where(and(eq(memberContents.organizationId, organizationId), eq(memberContents.catalogItemId, item.catalogItemId), eq(memberContents.active, true)));
    const released = rows.filter((r) => {
      const unlock = new Date(`${sale?.soldOn ?? today}T12:00:00Z`); unlock.setUTCDate(unlock.getUTCDate() + r.releaseAfterDays);
      return unlock.toISOString().slice(0, 10) <= today;
    });
    if (released.length) out.push({ product: item.description, contents: released.sort((a, b) => a.sortOrder - b.sortOrder).map((r) => ({ title: r.title, url: r.url, text: r.text, kind: r.kind })) });
  }
  return out;
}
