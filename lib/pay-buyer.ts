import { and, eq, sql } from "drizzle-orm";
import { installmentSurchargeCents } from "./asaas-fees";
import { assertCanSell } from "./billing";
import { todayIn } from "./dates";
import type { DB } from "./db";
import { documentKind, onlyDigits } from "./documents";
import { DomainError } from "./errors";
import { insertClient } from "./clients";
import { validWhatsapp } from "./lead";
import { createSale } from "./ledger";
import { maskDocument } from "./masks";
import { loadPlatformSettings } from "./platform-settings";
import { cents } from "./money";
import { findLinkProduct, inStock, isRealEstate } from "./pay-page";
import { DEMO_READ_ONLY, PUBLIC_DEMO_KEY } from "./onboarding";
import { allowAttempt, FORM_LIMIT } from "./rate-limit";
import { catalogBumps, catalogCoupons, catalogOffers, charges, clients, organizations } from "./schema";
import { couponDiscountCents, sanitizeUtm } from "./catalog-fatia2";
import { MIN_INSTALLMENT_CENTS, saleMinimumError } from "./fees";
import { signToken } from "./secret";
import { scheduleCartRecovery } from "./cart-recovery";
import { isSelfPurchase } from "./marketplace";
import { noteSelfPurchaseAttempt, resolveAffiliateLink } from "./marketplace-db";

export type BuyerInput = { nome: string; email?: string; whatsapp: string; document: string; catalogItemId: string; installments?: number; bump?: boolean; bumpIds?: string[]; offerId?: string | null; couponCode?: string; utm?: unknown; affiliateCode?: string };
export type BuyerResult = { ok: true; chargeToken: string } | { ok: false; error: string };

const MAX_NAME = 120;

// Formulário de compra do link de produto: cria ou reusa o cliente pelo documento, cria a venda à vista de origem 'link'
// e a cobrança pendente. O estoque só é conferido aqui; a baixa acontece na confirmação do pagamento (ledger.ts).
export async function submitBuyerForm(db: DB, input: BuyerInput, ctx: { ip: string | null; now?: Date }): Promise<BuyerResult> {
  const now = ctx.now ?? new Date();
  if (ctx.ip && !(await allowAttempt(db, `form:${ctx.ip}`, FORM_LIMIT, now))) return { ok: false, error: "limite de envios atingido" };

  const nome = String(input.nome ?? "").trim();
  const email = String(input.email ?? "").trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "e-mail inválido" };
  const whatsapp = String(input.whatsapp ?? "").trim();
  const document = String(input.document ?? "").trim();
  const digits = onlyDigits(document);
  if (!nome || nome.length > MAX_NAME || !validWhatsapp(whatsapp) || !input.catalogItemId) return { ok: false, error: "dados incompletos" };
  const parsedKind = digits ? documentKind(document) : null;
  if (digits && !parsedKind) return { ok: false, error: "CPF ou CNPJ inválido" };
  const kind: "pf" | "pj" = parsedKind ?? "pf";

  // O valor e a empresa saem do produto lido aqui, nunca do que veio no corpo. Imóvel não tem compra pelo link.
  const product = await findLinkProduct(db, input.catalogItemId);
  if (!product || isRealEstate(product.category)) return { ok: false, error: "dados incompletos" };
  const [org] = await db.select().from(organizations).where(eq(organizations.id, product.organizationId));
  if (!org) return { ok: false, error: "dados incompletos" };
  if (org.viewerKey === PUBLIC_DEMO_KEY) return { ok: false, error: DEMO_READ_ONLY };
  try {
    await assertCanSell(db, org, now);
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: "seu plano não permite vender agora" };
    throw error;
  }
  if (!inStock(product.stockQuantity)) return { ok: false, error: "estoque insuficiente" };
  const today0 = todayIn(org.timezone, now);
  const [offerRow] = input.offerId ? await db.select().from(catalogOffers).where(and(eq(catalogOffers.id, input.offerId), eq(catalogOffers.organizationId, org.id), eq(catalogOffers.catalogItemId, product.id))) : [];
  if (input.offerId && (!offerRow || !offerRow.active)) return { ok: false, error: "oferta indisponível" };
  const priceCents = offerRow?.priceCents ?? product.priceCents;
  const maxInstallments = offerRow?.maxInstallments ?? product.maxInstallments;
  // Order bumps: só itens configurados pelo lojista neste produto, conferidos no servidor. Desmarcado é o padrão.
  const configured = new Set((await db.select().from(catalogBumps).where(and(eq(catalogBumps.organizationId, org.id), eq(catalogBumps.catalogItemId, product.id)))).map(r=>r.bumpItemId));
  if (product.bumpItemId) configured.add(product.bumpItemId);
  if (input.bump && !product.bumpItemId) return { ok: false, error: "item extra indisponível" };
  const wanted = [...new Set([...(input.bumpIds ?? []), ...(input.bump && product.bumpItemId ? [product.bumpItemId] : [])])];
  const bumps: NonNullable<Awaited<ReturnType<typeof findLinkProduct>>>[] = [];
  for (const id of wanted) {
    if (!configured.has(id) || id === product.id) return { ok: false, error: "item extra indisponível" };
    const b = await findLinkProduct(db, id, org.id);
    if (!b) return { ok: false, error: "item extra indisponível" };
    if (!inStock(b.stockQuantity)) return { ok: false, error: "estoque insuficiente" };
    bumps.push(b);
  }
  const subtotal = priceCents + bumps.reduce((sum,b)=>sum+b.priceCents,0);
  let discount = 0; let coupon: typeof catalogCoupons.$inferSelect | null = null;
  const code = (input.couponCode ?? "").trim().toUpperCase();
  if (code) {
    [coupon] = await db.select().from(catalogCoupons).where(and(eq(catalogCoupons.organizationId, org.id), eq(catalogCoupons.catalogItemId, product.id), eq(catalogCoupons.code, code)));
    const value = coupon ? couponDiscountCents(coupon, subtotal, today0) : null;
    if (!coupon || value === null) return { ok: false, error: "cupom inválido ou vencido" };
    discount = value;
  }
  const baseCents = subtotal - discount;
  const minimumError = saleMinimumError(baseCents);
  if (minimumError) return { ok: false, error: minimumError };
  const installments = input.installments ?? 1;
  if (!Number.isInteger(installments) || installments < 1 || installments > maxInstallments) return { ok: false, error: "parcelamento inválido" };
  if (installments > 1 && Math.floor(baseCents / installments) < MIN_INSTALLMENT_CENTS) return { ok: false, error: "A parcela mínima é de R$ 10,00. Escolha menos parcelas." };

  // Parcelar no cartão custa o acréscimo do Asaas: o total é o preço base mais ele, dividido em N cobranças. À vista não tem acréscimo.
  // O acréscimo equaliza o líquido já descontada a margem da plataforma, que vem da configuração (marginBp e marginFixedCents).
  const { marginBp, marginFixedCents } = await loadPlatformSettings(db);
  const surcharge = installmentSurchargeCents(baseCents, installments, { marginBp, marginFixedCents });

  const today = todayIn(org.timezone, now);
  // Afiliado: link rastreado válido atribui; autofraude vende sem comissão e registra tentativa.
  let affiliate: { linkId: string; organizationId: string; commissionBp: number } | null = null;
  if (input.affiliateCode) {
    const resolved = await resolveAffiliateLink(db, product.id, input.affiliateCode);
    if (resolved) {
      const self = isSelfPurchase({
        affiliateOrganizationId: resolved.affiliate.id, merchantOrganizationId: org.id,
        affiliateEmail: resolved.affiliate.email, affiliateDocument: resolved.affiliate.document,
        buyerEmail: email, buyerDocument: document,
      });
      if (self) await noteSelfPurchaseAttempt(db, resolved.link.id, resolved.affiliate.id, org.id);
      else affiliate = { linkId: resolved.link.id, organizationId: resolved.affiliate.id, commissionBp: resolved.link.commissionBp };
    }
  }
  const saleId = await db.transaction(async (transaction) => {
    const tx = transaction as DB;
    // Dois envios juntos com o mesmo documento não podem criar dois clientes. Sem documento, não há o que deduplicar.
    const existing = digits
      ? await tx
          .select({ id: clients.id })
          .from(clients)
          .where(and(eq(clients.organizationId, org.id), sql`regexp_replace(${clients.document}, '[^0-9]', '', 'g') = ${digits}`))
          .limit(1)
      : [];
    if (digits) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`comprador:${org.id}:${digits}`}))`);
    // Cliente que já existe mantém os dados que tinha, inclusive o WhatsApp.
    const clientId =
      existing[0]?.id ??
      (await insertClient(tx, org.id, {
        kind,
        name: nome,
        document: digits ? maskDocument(document, kind) : "",
        email,
        phone: whatsapp,
        whatsapp,
        zip: "",
        state: "",
        city: "",
        district: "",
        street: "",
        number: "",
        complement: "",
        notes: "Cadastrado pelo link de produto.",
      }));
    if (coupon) await tx.update(catalogCoupons).set({ usedCount: sql`${catalogCoupons.usedCount} + 1` }).where(eq(catalogCoupons.id, coupon.id));
    return createSale(tx, org.id, {
      clientId,
      soldOn: today,
      discountCents: cents(discount), offerId: offerRow?.id ?? "", couponCode: code, utm: JSON.stringify(sanitizeUtm(input.utm)),
      affiliateLinkId: affiliate?.linkId ?? "", affiliateOrganizationId: affiliate?.organizationId ?? "", affiliateCommissionBp: affiliate?.commissionBp ?? 0,
      notes: "",
      mode: installments > 1 ? "parcelado" : "avista",
      entryCents: cents(0),
      installmentCount: installments,
      firstDue: today,
      periodicity: "mensal",
      // A primeira vence hoje e as demais a cada 30 dias.
      intervalDays: installments > 1 ? 30 : undefined,
      method: "Pix",
      surchargeCents: cents(surcharge),
      makeContract: false,
      source: "link",
      items: [
        { catalogItemId: product.id, description: offerRow ? `${product.name} — ${offerRow.name}` : product.name, kind: product.kind === "servico" ? "servico" : "produto", quantity: 1, unitCents: cents(priceCents) },
        ...bumps.map(b=>({ catalogItemId: b.id, description: b.name, kind: b.kind === "servico" ? "servico" as const : "produto" as const, quantity: 1, unitCents: cents(b.priceCents) })),
      ],
    });
  });
  // O comprador segue com a 1ª cobrança, a que vence hoje.
  const [charge] = await db.select({ id: charges.id }).from(charges).where(and(eq(charges.organizationId, org.id), eq(charges.saleId, saleId), eq(charges.number, 1)));
  if (!charge) throw new DomainError("A cobrança não foi criada.");
  if (email) await scheduleCartRecovery(db, { organizationId: org.id, chargeId: charge.id, saleId, now });
  return { ok: true, chargeToken: signToken(charge.id) };
}
