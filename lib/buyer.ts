import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { hashPassword, normalizeEmail, verifyPassword, MIN_PASSWORD } from "./auth";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { buyerMagicLinks, buyerProgress, buyerSessions, buyerUsers, catalogItems, charges, clients, memberContents, memberModules, organizations, saleItems, sales } from "./schema";

export const BUYER_COOKIE = "rf_aluno";
export const BUYER_SESSION_DAYS = 30;
export const BUYER_MAGIC_MINUTES = 60;
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export type Buyer = { id: string; email: string; name: string };

async function paidPurchases(db: DB, email: string) {
  return db.select({ org: organizations, client: clients, sale: sales, charge: charges })
    .from(clients)
    .innerJoin(sales, and(eq(sales.organizationId, clients.organizationId), eq(sales.clientId, clients.id)))
    .innerJoin(charges, and(eq(charges.organizationId, sales.organizationId), eq(charges.saleId, sales.id)))
    .innerJoin(organizations, eq(organizations.id, clients.organizationId))
    .where(sql`lower(${clients.email}) = ${normalizeEmail(email)} and ${charges.paidCents} >= ${charges.amountCents} and ${charges.status} <> 'cancelada'`);
}

export async function buyerHasPaidPurchase(db: DB, email: string): Promise<boolean> {
  return (await paidPurchases(db, email)).length > 0;
}

async function ensureBuyer(db: DB, emailInput: string, name = "", now = new Date()): Promise<Buyer> {
  const email = normalizeEmail(emailInput);
  const [existing] = await db.select().from(buyerUsers).where(eq(buyerUsers.email, email));
  if (existing) return { id: existing.id, email: existing.email, name: existing.name || name };
  const buyer = { id: randomUUID(), email, name: name.trim().slice(0, 120) };
  await db.insert(buyerUsers).values({ ...buyer, passwordHash: "", emailVerifiedAt: null, createdAt: now.toISOString() }).onConflictDoNothing();
  const [row] = await db.select().from(buyerUsers).where(eq(buyerUsers.email, email));
  return { id: row.id, email: row.email, name: row.name };
}

// Link mágico só nasce para e-mail com compra paga. Quem chama responde igual
// nos dois casos, para a tela não revelar quem comprou.
export async function createBuyerMagicLink(db: DB, emailInput: string, origin: string, now = new Date()): Promise<{ buyer: Buyer; link: string } | null> {
  const purchases = await paidPurchases(db, emailInput);
  if (!purchases.length) return null;
  const buyer = await ensureBuyer(db, emailInput, purchases[0].client.name, now);
  const token = randomBytes(32).toString("base64url");
  await db.delete(buyerMagicLinks).where(eq(buyerMagicLinks.buyerId, buyer.id));
  await db.insert(buyerMagicLinks).values({ id: randomUUID(), buyerId: buyer.id, tokenHash: tokenHash(token), expiresAt: new Date(now.getTime() + BUYER_MAGIC_MINUTES * 60_000).toISOString(), usedAt: null, createdAt: now.toISOString() });
  return { buyer, link: `${origin.replace(/\/$/, "")}/aluno/entrar?token=${token}` };
}

export async function createBuyerSession(db: DB, buyerId: string, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + BUYER_SESSION_DAYS * 86400_000);
  await db.insert(buyerSessions).values({ id: randomUUID(), buyerId, tokenHash: tokenHash(token), expiresAt: expiresAt.toISOString(), createdAt: now.toISOString() });
  return { token, expiresAt };
}

export async function consumeBuyerMagicLink(db: DB, token: string, now = new Date()): Promise<Buyer> {
  const claimed = await db.update(buyerMagicLinks).set({ usedAt: now.toISOString() })
    .where(and(eq(buyerMagicLinks.tokenHash, tokenHash(token)), isNull(buyerMagicLinks.usedAt), gt(buyerMagicLinks.expiresAt, now.toISOString())))
    .returning({ buyerId: buyerMagicLinks.buyerId });
  if (!claimed.length) throw new DomainError("Este link expirou ou já foi usado. Peça um novo.");
  await db.update(buyerUsers).set({ emailVerifiedAt: now.toISOString() }).where(eq(buyerUsers.id, claimed[0].buyerId));
  const [buyer] = await db.select().from(buyerUsers).where(eq(buyerUsers.id, claimed[0].buyerId));
  return { id: buyer.id, email: buyer.email, name: buyer.name };
}

export async function buyerFromToken(db: DB, token: string | undefined, now = new Date()): Promise<Buyer | null> {
  if (!token) return null;
  const [row] = await db.select({ id: buyerUsers.id, email: buyerUsers.email, name: buyerUsers.name })
    .from(buyerSessions).innerJoin(buyerUsers, eq(buyerUsers.id, buyerSessions.buyerId))
    .where(and(eq(buyerSessions.tokenHash, tokenHash(token)), gt(buyerSessions.expiresAt, now.toISOString())));
  return row ?? null;
}

export async function endBuyerSession(db: DB, token: string | undefined) {
  if (token) await db.delete(buyerSessions).where(eq(buyerSessions.tokenHash, tokenHash(token)));
}

export async function setBuyerPassword(db: DB, buyerId: string, password: string) {
  if (password.length < MIN_PASSWORD) throw new DomainError(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
  await db.update(buyerUsers).set({ passwordHash: await hashPassword(password) }).where(eq(buyerUsers.id, buyerId));
}

export async function authenticateBuyer(db: DB, emailInput: string, password: string): Promise<Buyer | null> {
  const [row] = await db.select().from(buyerUsers).where(eq(buyerUsers.email, normalizeEmail(emailInput)));
  if (!row?.passwordHash || !(await verifyPassword(password, row.passwordHash))) return null;
  return { id: row.id, email: row.email, name: row.name };
}

export type BuyerContent = { id: string; title: string; kind: string; url: string; text: string; completed: boolean; lockedUntil: string | null };
export type BuyerProduct = { organizationId: string; company: string; itemId: string; product: string; modules: { id: string; title: string; contents: BuyerContent[] }[]; progressPercent: number };

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}

// Biblioteca do aluno: só produto de venda paga do e-mail verificado, agrupado
// por lojista/produto/módulo, com liberação programada e progresso.
export async function buyerLibrary(db: DB, buyer: Buyer, today = new Date().toISOString().slice(0, 10)): Promise<BuyerProduct[]> {
  const purchases = await paidPurchases(db, buyer.email);
  const done = new Set((await db.select().from(buyerProgress).where(eq(buyerProgress.buyerId, buyer.id))).map((r) => r.contentId));
  const byProduct = new Map<string, BuyerProduct & { paidOn: string }>();
  for (const purchase of purchases) {
    const items = await db.select().from(saleItems).where(and(eq(saleItems.organizationId, purchase.org.id), eq(saleItems.saleId, purchase.sale.id)));
    for (const item of items) {
      if (!item.catalogItemId) continue;
      const key = `${purchase.org.id}:${item.catalogItemId}`;
      const paidOn = purchase.charge.paidOn ?? purchase.sale.soldOn;
      const existing = byProduct.get(key);
      if (existing && existing.paidOn <= paidOn) continue;
      const [catalog] = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, purchase.org.id), eq(catalogItems.id, item.catalogItemId)));
      const modules = (await db.select().from(memberModules).where(and(eq(memberModules.organizationId, purchase.org.id), eq(memberModules.catalogItemId, item.catalogItemId), eq(memberModules.active, true)))).sort((a, b) => a.sortOrder - b.sortOrder);
      const contents = (await db.select().from(memberContents).where(and(eq(memberContents.organizationId, purchase.org.id), eq(memberContents.catalogItemId, item.catalogItemId), eq(memberContents.active, true)))).sort((a, b) => a.sortOrder - b.sortOrder);
      const moduleMap = new Map<string, { id: string; title: string; contents: BuyerContent[] }>();
      for (const mod of modules) moduleMap.set(mod.id, { id: mod.id, title: mod.title, contents: [] });
      if (!moduleMap.has("")) moduleMap.set("", { id: "", title: modules.length ? "Conteúdos" : "Seu acesso", contents: [] });
      let total = 0; let completed = 0;
      for (const content of contents) {
        const mod = modules.find((m) => m.id === content.moduleId);
        const unlock = addDays(paidOn, Math.max(mod?.releaseAfterDays ?? 0, content.releaseAfterDays));
        const locked = unlock > today;
        total += 1; if (done.has(content.id)) completed += 1;
        (moduleMap.get(content.moduleId) ?? moduleMap.get("")!).contents.push({
          id: content.id, title: content.title, kind: content.kind,
          url: locked ? "" : content.url, text: locked ? "" : content.text,
          completed: done.has(content.id), lockedUntil: locked ? unlock : null,
        });
      }
      if (catalog?.digitalDeliveryUrl || catalog?.digitalDeliveryText) {
        total += 1;
        moduleMap.get("")!.contents.unshift({ id: `entrega:${item.catalogItemId}`, title: "Entrega do produto", kind: "link", url: catalog.digitalDeliveryUrl, text: catalog.digitalDeliveryText, completed: false, lockedUntil: null });
      }
      byProduct.set(key, {
        organizationId: purchase.org.id, company: purchase.org.tradeName, itemId: item.catalogItemId,
        product: catalog?.name ?? item.description, paidOn,
        modules: [...moduleMap.values()].filter((m) => m.contents.length),
        progressPercent: total ? Math.round((completed / total) * 100) : 0,
      });
    }
  }
  return [...byProduct.values()].map(({ paidOn: _paidOn, ...rest }) => rest);
}

export async function setBuyerProgress(db: DB, buyer: Buyer, contentId: string, completed: boolean, now = new Date()) {
  const library = await buyerLibrary(db, buyer, now.toISOString().slice(0, 10));
  const allowed = library.some((p) => p.modules.some((m) => m.contents.some((c) => c.id === contentId && !c.lockedUntil)));
  if (!allowed) throw new DomainError("Conteúdo não encontrado na sua biblioteca.");
  if (completed) await db.insert(buyerProgress).values({ id: randomUUID(), buyerId: buyer.id, contentId, completedAt: now.toISOString() }).onConflictDoNothing();
  else await db.delete(buyerProgress).where(and(eq(buyerProgress.buyerId, buyer.id), eq(buyerProgress.contentId, contentId)));
}
