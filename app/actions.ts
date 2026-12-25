"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { canMember, type Permission } from "../lib/access";
import { DEMO_READ_ONLY } from "../lib/onboarding";
import { AsaasError } from "../lib/asaas";
import { trustedOrigin } from "../lib/app-origin";
import { isPayMethod, type StartPaymentResult } from "../lib/asaas-checkout";
import { linkMerchantAccount, setReceivingMode, unlinkMerchantAccount } from "../lib/asaas-merchant";
import { receiveManually, reverseWithAsaas } from "../lib/asaas-settle";
import { assertCanSell, canReceiveOnlineNow, isPlan } from "../lib/billing";
import { connectWhatsApp, disconnectWhatsApp, saveSignupSettings } from "../lib/whatsapp-connect";
import { todayIn } from "../lib/dates";
import { quoteFormSchema, toQuoteInput } from "../lib/quote-form";
import { cancelQuote, createQuote, deleteQuote, duplicateQuote, markQuoteLost, sendQuote, setFollowupPaused, updateQuote } from "../lib/quotes";
import { FOLLOWUP_STAGES, markQuoteFollowupSent, unmarkQuoteFollowupSent } from "../lib/quote-followup";
import { submitQuote } from "../lib/quote-send";
import { documentKind, isValidCnpj } from "../lib/documents";
import { DomainError } from "../lib/errors";
import { cancelSale, changeDueDate, createCharge, createContractForSale, createSale, deleteSale, endSubscription, updateSale, type SaleInput } from "../lib/ledger";
import { lateSettingsError } from "../lib/late";
import { cents, parsePercentBp, parseReais } from "../lib/money";
import { productPayUrl, requestOrigin } from "../lib/pay-link";
import { createReceipt, deleteReceipt, duplicateReceipt, MAX_RECEIPT_TEXT, updateReceipt } from "../lib/recibo-avulso";
import { parseLogo, removeLogo, saveLogo } from "../lib/logo";
import { parsePhoto, saveCatalogPhotos } from "../lib/photos";
import { deleteMemberContent, deleteMemberModule, moveMemberContent, moveMemberModule, saveMemberContent, saveMemberModule } from "../lib/member-admin";
import { isPlatformOwner } from "../lib/platform-owner";
import { generateWebhookToken, parsePlatformForm, saveWhatsAppForm, savePlatformSettings, testPlatformConnection } from "../lib/platform-settings";
import { requireSession, type Session } from "../lib/session";
import { cancelPlan, choosePlan, grantCourtesy, payPlanInvoice, planPaid, revokeCourtesy } from "../lib/subscription";
import { createPromotion, endPromotion, parsePromotionForm } from "../lib/promotions";
import { catalogSchema, chargeSchema, clientSchema, dueSchema, paymentSchema, saleSchema, toClientInput } from "../lib/schemas";
import type { z } from "zod";
import type { DB } from "../lib/db";
import { campaignRecipients, campaigns, catalogBumps, catalogCoupons, catalogItems, catalogOffers, memberContents, clients, fiscalDocuments, organizations, supportTickets, type ReminderStage } from "../lib/schema";
import { validPixelId, validWebhookUrl } from "../lib/catalog-fatia2";
import { deleteCatalogItem } from "../lib/catalog-delete";
import { saveWhatsAppSettings } from "../lib/whatsapp-credits";
import { buyAutomationPlan, buyWhatsAppCredits } from "../lib/platform-billing";
import { saleMinimumError } from "../lib/fees";
import { encryptSecret } from "../lib/crypto";
import type { FollowupStage } from "../lib/quote";
import { markReminderSent, STAGES, unmarkReminderSent } from "../lib/reminder";
import { saveEmailForm, sendEmail } from "../lib/mailer";
import { inviteMember, removeMember, updateMember } from "../lib/team";
import { openSubaccount } from "../lib/subaccount";
import { requestWithdrawal } from "../lib/withdrawals";
import { submitDefense } from "../lib/risk";
import { registerReturn, respondRefund } from "../lib/refund-queue";
import { issueFiscalDocument } from "../lib/fiscal";
import { eraseLead } from "../lib/lead";
import { eraseClient } from "../lib/privacy";
import { loadPlatformSettings } from "../lib/platform-settings";
import { insertCatalog, insertClient, updateCatalog, updateClient } from "../lib/tenant";
import { decideAffiliation, decideContentReport, decideReportAppeal, precautionaryRemoval, requestAffiliation, submitReportAppeal, submitReportDefense } from "../lib/marketplace-db";
import { isBrazilZone } from "../lib/zones";

function fail(error: unknown) {
  if (error instanceof DomainError || error instanceof AsaasError) return { ok: false as const, error: error.message };
  console.error(error);
  return { ok: false as const, error: "Não foi possível concluir. Revise os dados." };
}

async function allow(permission: Permission) {
  const session = await requireSession();
  // O papel decide; as permissões extras do membro (hoje só "Fazer recibo") somam por cima.
  if (!canMember(session, permission)) throw new DomainError("Seu papel não pode fazer esta ação.");
  if (session.publicDemo) throw new DomainError(DEMO_READ_ONLY);
  return session;
}

// O ator da ação de equipe: o e-mail da linha de membro ativa e o papel + extras que a sessão resolveu.
function actorOf(session: Session) {
  return { email: session.actorEmail, role: session.role, permissions: session.permissions };
}

// Só o dono da plataforma mexe nas credenciais. Quem não é dono recebe a mesma recusa de quem não tem papel.
async function owner() {
  const session = await requireSession();
  if (!isPlatformOwner(session)) throw new DomainError("Só o dono da plataforma pode fazer esta ação.");
  return session;
}

// Dinheiro mudou de lugar: o menu, o Início e as listas leem isso.
function refreshMoney() {
  revalidatePath("/", "layout");
}

function parseStock(kind: string, stock: string) {
  if (kind !== "produto" || stock.trim() === "") return null;
  const quantity = Number(stock);
  if (!Number.isInteger(quantity) || quantity < 0) throw new DomainError("Informe o estoque em unidades inteiras.");
  return quantity;
}

function priceOf(text: string) {
  try {
    const value = parseReais(text);
    if (value > 0) return value;
  } catch {
    // cai na mensagem abaixo
  }
  throw new DomainError("Informe o preço, por exemplo 49,90.");
}

export async function createClientAction(raw: unknown) {
  const parsed = clientSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message || "Revise os dados do cliente." };
  try {
    const { db, org } = await allow("clientes.gravar");
    const clientId = await insertClient(db, org.id, toClientInput(parsed.data));
    revalidatePath("/", "layout");
    return { ok: true as const, clientId };
  } catch (error) {
    return fail(error);
  }
}

export async function updateClientAction(clientId: string, raw: unknown) {
  const parsed = clientSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message || "Revise os dados do cliente." };
  try {
    const { db, org } = await allow("clientes.gravar");
    await updateClient(db, org.id, clientId, toClientInput(parsed.data));
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function saveCatalogAction(formData: FormData) {
  const parsed = catalogSchema.safeParse({
    kind: formData.get("kind"),
    name: formData.get("name"),
    description: formData.get("description") ?? "",
    price: formData.get("price"),
    category: formData.get("category") ?? "",
    sku: formData.get("sku") ?? "",
    stock: formData.get("stock") ?? "",
  });
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message || "Revise o item." };
  try {
    const { db, org } = await allow("catalogo.gravar");
    const priceCents = priceOf(parsed.data.price);
    const minimumError = saleMinimumError(priceCents);
    if (minimumError) throw new DomainError(minimumError);
    const files = [...formData.getAll("photos"), formData.get("photo")].filter((f): f is File => f instanceof File && f.size > 0);
    // As imagens são conferidas antes de gravar o item, para uma imagem ruim não deixar um item pela metade.
    const photos = await Promise.all(files.slice(0, 10).map(async (file) => parsePhoto(new Uint8Array(await file.arrayBuffer()))));
    const { stock, ...item } = parsed.data;
    // Campo ausente não mexe no parcelamento; o que vier é validado (inteiro de 1 a 12) em tenant.ts.
    const rawInstallments = formData.get("maxInstallments");
    const maxInstallments = rawInstallments === null || rawInstallments === "" ? undefined : Number(rawInstallments);
    const rawAnchor = String(formData.get("anchorPrice") ?? "").trim();
    const rawGuarantee = String(formData.get("guaranteeDays") ?? "").trim();
    const input = { ...item, priceCents, stockQuantity: parseStock(item.kind, stock), maxInstallments, bumpItemId: String(formData.get("bumpItemId") ?? ""), digitalDeliveryUrl: String(formData.get("digitalDeliveryUrl") ?? ""), digitalDeliveryText: String(formData.get("digitalDeliveryText") ?? ""), format: String(formData.get("format") ?? ""), anchorPriceCents: rawAnchor ? priceOf(rawAnchor) : null, guaranteeDays: rawGuarantee === "" ? 7 : Number(rawGuarantee), thankYouText: String(formData.get("thankYouText") ?? ""), thankYouUrl: String(formData.get("thankYouUrl") ?? ""), upsellItemId: String(formData.get("upsellItemId") ?? ""), downsellItemId: String(formData.get("downsellItemId") ?? ""), showcaseEnabled: formData.get("showcaseEnabled") === "sim", affiliateCommissionBp: Math.round(Number(String(formData.get("affiliateCommissionPercent") ?? "0").replace(",", ".")) * 100) || 0, affiliateApproval: String(formData.get("affiliateApproval") ?? "manual"), ownershipDeclared: formData.get("ownershipDeclared") === "sim", showcaseTermsAccepted: formData.get("showcaseTermsAccepted") === "sim" };
    const existing = String(formData.get("id") || "");
    let itemId = existing;
    if (existing) await updateCatalog(db, org.id, existing, input);
    else itemId = await insertCatalog(db, org.id, input);
    if (photos.length) await saveCatalogPhotos(db, org.id, itemId, photos, { replace: true });
    // Fatia 2: bumps múltiplos, oferta, cupom, pixel/UTM e webhook do lojista.
    const bumpIds = formData.getAll("bumpItemIds").map(String).filter(Boolean);
    if (bumpIds.length) {
      await db.delete(catalogBumps).where(and(eq(catalogBumps.organizationId, org.id), eq(catalogBumps.catalogItemId, itemId)));
      for (const [i, bumpId] of [...new Set(bumpIds)].entries()) if (bumpId !== itemId) await db.insert(catalogBumps).values({ id: crypto.randomUUID(), organizationId: org.id, catalogItemId: itemId, bumpItemId: bumpId, sortOrder: i }).onConflictDoNothing();
    }
    const offerName = String(formData.get("offerName") ?? "").trim(); const offerPrice = String(formData.get("offerPrice") ?? "").trim();
    if (offerName && offerPrice && saleMinimumError(priceOf(offerPrice))) throw new DomainError("A oferta precisa respeitar a venda mínima de R$ 19,90.");
    if (offerName && offerPrice) await db.insert(catalogOffers).values({ id: crypto.randomUUID(), organizationId: org.id, catalogItemId: itemId, name: offerName.slice(0,80), priceCents: priceOf(offerPrice), anchorPriceCents: null, maxInstallments: maxInstallments ?? 1, active: true, createdAt: new Date().toISOString() });
    const couponCode = String(formData.get("couponCode") ?? "").trim().toUpperCase(); const couponValue = Number(formData.get("couponValue") ?? 0);
    if (couponCode && couponValue > 0) {
      const kind = String(formData.get("couponKind") ?? "percentual") === "fixo" ? "fixo" : "percentual";
      const value = kind === "percentual" ? Math.min(90, Math.round(couponValue)) : priceOf(String(couponValue));
      await db.insert(catalogCoupons).values({ id: crypto.randomUUID(), organizationId: org.id, catalogItemId: itemId, code: couponCode.slice(0,40), kind, value, validFrom: String(formData.get("couponValidFrom") ?? ""), validUntil: String(formData.get("couponValidUntil") ?? ""), maxUses: Number(formData.get("couponMaxUses") ?? 0) || null, usedCount: 0, active: true, createdAt: new Date().toISOString() }).onConflictDoNothing();
    }
    const metaPixelId = String(formData.get("metaPixelId") ?? "").trim(); const googleTagId = String(formData.get("googleTagId") ?? "").trim(); const tiktokPixelId = String(formData.get("tiktokPixelId") ?? "").trim(); const saleWebhookUrl = String(formData.get("saleWebhookUrl") ?? "").trim(); const saleWebhookSecret = String(formData.get("saleWebhookSecret") ?? "").trim(); const metaConversionsToken = String(formData.get("metaConversionsToken") ?? "").trim();
    if (![metaPixelId, googleTagId, tiktokPixelId].every(validPixelId)) throw new DomainError("Confira os IDs de pixel.");
    if (!validWebhookUrl(saleWebhookUrl)) throw new DomainError("Webhook precisa ser https.");
    if (metaPixelId || googleTagId || tiktokPixelId || saleWebhookUrl || saleWebhookSecret || metaConversionsToken) await db.update(organizations).set({ metaPixelId, googleTagId, tiktokPixelId, saleWebhookUrl, ...(saleWebhookSecret ? { saleWebhookSecretEnc: encryptSecret(saleWebhookSecret) } : {}), ...(metaConversionsToken ? { metaConversionsTokenEnc: encryptSecret(metaConversionsToken) } : {}) }).where(eq(organizations.id, org.id));
    const memberTitle = String(formData.get("memberTitle") ?? "").trim(); const memberUrl = String(formData.get("memberUrl") ?? "").trim(); const memberText = String(formData.get("memberText") ?? "").trim();
    if (memberTitle && (memberUrl || memberText)) {
      await saveMemberContent(db, org.id, itemId, { title: memberTitle, kind: String(formData.get("memberKind") ?? "link"), url: memberUrl, text: memberText });
    }
    revalidatePath("/produtos");
    return { ok: true as const, itemId };
  } catch (error) {
    return fail(error);
  }
}

// O token do link nasce aqui, no servidor, e só para produto ativo da própria empresa.
export async function productLinkAction(id: string) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    return { ok: true as const, url: await productPayUrl(db, org.id, id, await requestOrigin()) };
  } catch (error) {
    return fail(error);
  }
}

export async function toggleCatalogAction(id: string, active: boolean) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    await db.update(catalogItems).set({ active }).where(and(eq(catalogItems.organizationId, org.id), eq(catalogItems.id, id)));
    revalidatePath("/produtos");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteCatalogAction(id: string) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    const result = await deleteCatalogItem(db, org.id, id);
    if (result.outcome === "missing") return { ok: false as const, error: "Produto não encontrado." };
    revalidatePath("/produtos");
    return { ok: true as const, outcome: result.outcome };
  } catch (error) {
    return fail(error);
  }
}

export async function saveMemberModuleAction(itemId: string, formData: FormData) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    await saveMemberModule(db, org.id, itemId, { id: String(formData.get("id") ?? "") || undefined, title: String(formData.get("title") ?? ""), releaseAfterDays: Number(formData.get("releaseAfterDays") ?? 0), active: formData.get("active") !== "nao" });
    revalidatePath(`/produtos/${itemId}/membros`);
    return { ok: true as const };
  } catch (error) { return fail(error); }
}
export async function saveMemberContentAction(itemId: string, formData: FormData) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    await saveMemberContent(db, org.id, itemId, { id: String(formData.get("id") ?? "") || undefined, moduleId: String(formData.get("moduleId") ?? ""), title: String(formData.get("title") ?? ""), kind: String(formData.get("kind") ?? "link"), url: String(formData.get("url") ?? ""), text: String(formData.get("text") ?? ""), releaseAfterDays: Number(formData.get("releaseAfterDays") ?? 0), active: formData.get("active") !== "nao" });
    revalidatePath(`/produtos/${itemId}/membros`);
    return { ok: true as const };
  } catch (error) { return fail(error); }
}
export async function memberAdminMoveAction(itemId: string, kind: "module" | "content", id: string, direction: -1 | 1) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    if (kind === "module") await moveMemberModule(db, org.id, itemId, id, direction); else await moveMemberContent(db, org.id, itemId, id, direction);
    revalidatePath(`/produtos/${itemId}/membros`);
    return { ok: true as const };
  } catch (error) { return fail(error); }
}
export async function memberAdminDeleteAction(itemId: string, kind: "module" | "content", id: string) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    if (kind === "module") await deleteMemberModule(db, org.id, itemId, id); else await deleteMemberContent(db, org.id, itemId, id);
    revalidatePath(`/produtos/${itemId}/membros`);
    return { ok: true as const };
  } catch (error) { return fail(error); }
}

function toSaleInput(data: z.infer<typeof saleSchema>): SaleInput {
  return {
    clientId: data.clientId ?? "",
    soldOn: data.soldOn,
    discountCents: cents(data.discountCents),
    notes: data.notes,
    mode: data.mode,
    entryCents: cents(data.entryCents),
    installmentCount: data.installmentCount,
    firstDue: data.firstDue,
    periodicity: data.periodicity,
    interestMonthlyBp: data.interestMonthlyBp,
    adjustYearlyBp: data.adjustYearlyBp,
    method: data.method,
    makeContract: false,
    items: data.items.map((item) => ({ ...item, unitCents: cents(item.unitCents) })),
    paidNow: data.paidNow,
  };
}

export async function createSaleAction(raw: unknown) {
  const parsed = saleSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message || "Revise a venda." };
  try {
    const session = await allow("vendas.criar");
    await assertCanSell(session.db, session.org);
    const { newClient, paidNow } = parsed.data;
    if (newClient && !canMember(session, "clientes.gravar")) throw new DomainError("Seu papel não pode cadastrar clientes.");
    if (paidNow && !canMember(session, "pagamentos.registrar")) throw new DomainError("Seu papel não pode registrar recebimentos.");
    const client = newClient ? toClientInput({ ...newClient, email: "", zip: "", state: "", city: "", district: "", street: "", number: "", complement: "", notes: "" }) : undefined;
    const saleId = await createSale(session.db, session.org.id, toSaleInput(parsed.data), client, parsed.data.idempotencyKey);
    refreshMoney();
    return { ok: true as const, saleId, received: Boolean(paidNow) };
  } catch (error) {
    return fail(error);
  }
}

type ReceiptForm = { clientName: string; clientDocument: string; amount: string; description: string; paidOn: string; text?: string };

function receiptInput(raw: ReceiptForm, fallbackText: string) {
  let amountCents = 0;
  try {
    amountCents = parseReais(String(raw.amount ?? ""));
  } catch {
    throw new DomainError("Informe o valor, por exemplo 150,00.");
  }
  return {
    clientName: String(raw.clientName ?? ""),
    clientDocument: String(raw.clientDocument ?? ""),
    amountCents,
    description: String(raw.description ?? ""),
    paidOn: String(raw.paidOn ?? ""),
    // Sem o campo, vale o texto padrão da empresa. Com o campo (mesmo vazio), vale o que a pessoa deixou.
    text: raw.text === undefined ? fallbackText : String(raw.text),
  };
}

export async function createReceiptAction(raw: ReceiptForm) {
  try {
    const { db, org } = await allow("recibos.criar");
    const id = await createReceipt(db, org.id, receiptInput(raw, org.receiptText));
    revalidatePath("/recibos");
    return { ok: true as const, id };
  } catch (error) {
    return fail(error);
  }
}

export async function updateReceiptAction(id: string, raw: ReceiptForm) {
  try {
    const { db, org } = await allow("recibos.criar");
    // Sem o campo "text", o recibo fica com o texto vazio e volta a usar o padrão da empresa.
    await updateReceipt(db, org.id, String(id), receiptInput(raw, ""));
    revalidatePath("/recibos");
    revalidatePath(`/recibos/${id}`);
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function duplicateReceiptAction(id: string) {
  try {
    const { db, org } = await allow("recibos.criar");
    const newId = await duplicateReceipt(db, org.id, String(id));
    revalidatePath("/recibos");
    return { ok: true as const, id: newId };
  } catch (error) {
    return fail(error);
  }
}
export async function deleteReceiptAction(id: string) {
  try {
    const { db, org } = await allow("recibos.criar");
    await deleteReceipt(db, org.id, String(id));
    revalidatePath("/recibos");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}
export async function updateSaleAction(saleId: string, raw: unknown) {
  const parsed = saleSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message || "Revise a venda." };
  try {
    const { db, org } = await allow("vendas.editar");
    await updateSale(db, org.id, saleId, toSaleInput(parsed.data));
    refreshMoney();
    return { ok: true as const, saleId };
  } catch (error) {
    return fail(error);
  }
}

export async function payAction(raw: unknown) {
  const parsed = paymentSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: "Revise o valor e a data do recebimento." };
  try {
    const { db, org } = await allow("pagamentos.registrar");
    const { paymentId, warning } = await receiveManually(db, org.id, {
      chargeId: parsed.data.chargeId,
      amountCents: parseReais(parsed.data.amount),
      feeCents: parseReais(parsed.data.fee || "0"),
      paidOn: parsed.data.paidOn,
      method: parsed.data.method,
      note: "",
      idempotencyKey: parsed.data.idempotencyKey,
    });
    refreshMoney();
    return { ok: true as const, paymentId, warning };
  } catch (error) {
    return fail(error);
  }
}

export async function reverseAction(chargeId: string) {
  try {
    const { db, org } = await allow("pagamentos.estornar");
    const { warning } = await reverseWithAsaas(db, org.id, chargeId);
    refreshMoney();
    return { ok: true as const, warning };
  } catch (error) {
    return fail(error);
  }
}

export async function dueAction(raw: unknown) {
  const parsed = dueSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: "Informe o novo vencimento." };
  try {
    const { db, org } = await allow("pagamentos.registrar");
    await changeDueDate(db, org.id, parsed.data.chargeId, parsed.data.dueOn);
    refreshMoney();
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function createChargeAction(raw: unknown) {
  const parsed = chargeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: "Escolha o cliente, o valor e o vencimento." };
  try {
    const { db, org } = await allow("cobrancas.gravar");
    await assertCanSell(db, org);
    const chargeId = await createCharge(db, org.id, { clientId: parsed.data.clientId, amountCents: priceOf(parsed.data.amount), dueOn: parsed.data.dueOn, method: parsed.data.method, idempotencyKey: parsed.data.idempotencyKey });
    refreshMoney();
    return { ok: true as const, chargeId };
  } catch (error) {
    return fail(error);
  }
}

export async function cancelSaleAction(saleId: string) {
  try {
    const { db, org } = await allow("vendas.cancelar");
    await cancelSale(db, org.id, saleId);
    refreshMoney();
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteSaleAction(saleId: string) {
  try {
    const { db, org } = await allow("vendas.excluir");
    await deleteSale(db, org.id, saleId);
    refreshMoney();
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function contractForSaleAction(saleId: string) {
  try {
    const { db, org } = await allow("contratos.alterar");
    const contractId = await createContractForSale(db, org.id, saleId);
    revalidatePath(`/vendas/${saleId}`);
    return { ok: true as const, contractId };
  } catch (error) {
    return fail(error);
  }
}

export async function endSubscriptionAction(saleId: string) {
  try {
    const { db, org } = await allow("recorrencias.alterar");
    await endSubscription(db, org.id, saleId, todayIn(org.timezone));
    refreshMoney();
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function companyAction(formData: FormData) {
  try {
    const { db, org } = await allow("empresa.gravar");
    const document = String(formData.get("document") || "").trim();
    if (document && !isValidCnpj(document) && documentKind(document) !== "pf") return { ok: false as const, error: "CNPJ ou CPF inválido." };
    const timezone = String(formData.get("timezone") || org.timezone);
    if (timezone !== org.timezone && !isBrazilZone(timezone)) return { ok: false as const, error: "Escolha um fuso horário da lista." };
    let late: { lateFineBp: number; lateInterestMonthlyBp: number };
    try {
      late = {
        lateFineBp: parsePercentBp(String(formData.get("lateFine") || "0")),
        lateInterestMonthlyBp: parsePercentBp(String(formData.get("lateInterest") || "0")),
      };
    } catch {
      return { ok: false as const, error: "Informe multa e juros como percentual, por exemplo 2 ou 1,5." };
    }
    const lateError = lateSettingsError(late);
    if (lateError) return { ok: false as const, error: lateError };
    const tradeName = String(formData.get("tradeName") || "").trim();
    if (tradeName.length < 2) return { ok: false as const, error: "Informe o nome da empresa." };
    const receiptText = String(formData.get("receiptText") || "").trim();
    if (receiptText.length > MAX_RECEIPT_TEXT) return { ok: false as const, error: `O texto padrão do recibo passa de ${MAX_RECEIPT_TEXT} letras.` };
    const file = formData.get("logo");
    const logo = file instanceof File && file.size > 0 ? parseLogo(new Uint8Array(await file.arrayBuffer())) : null;
    await db
      .update(organizations)
      .set({
        ...late,
        tradeName,
        legalName: String(formData.get("legalName") || "").trim(),
        document,
        email: String(formData.get("email") || "").trim(),
        phone: String(formData.get("phone") || "").trim(),
        address: String(formData.get("address") || "").trim(),
        timezone,
        receiptText,
      })
      .where(eq(organizations.id, org.id));
    if (logo) await saveLogo(db, org.id, logo);
    else if (formData.get("removeLogo")) await removeLogo(db, org.id);
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function receivingAction(formData: FormData) {
  try {
    const { db, org } = await allow("empresa.gravar");
    const mode = String(formData.get("mode") || "gestao");
    if (mode !== "gestao" && mode !== "integrado") return { ok: false as const, error: "Escolha como você recebe." };
    const pixKey = String(formData.get("pixKey") || "").trim().slice(0, 140);
    const paymentInstructions = String(formData.get("instructions") || "").trim().slice(0, 600);
    await setReceivingMode(db, org.id, mode);
    await db.update(organizations).set({ pixKey, paymentInstructions }).where(eq(organizations.id, org.id));
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// A chave do lojista só passa por aqui para descobrir a carteira. Nada dela é guardado nem devolvido.
export async function connectAsaasAction(apiKey: string) {
  try {
    const { db, org } = await allow("empresa.gravar");
    const { accountName } = await linkMerchantAccount(db, org.id, apiKey);
    revalidatePath("/", "layout");
    return { ok: true as const, accountName };
  } catch (error) {
    return fail(error);
  }
}

export async function openSubaccountAction(formData: FormData) {
  try {
    const { db, org } = await allow("empresa.gravar");
    await openSubaccount(db, org.id, Object.fromEntries(formData));
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function withdrawAction(amount: string, pixKey: string) {
  try {
    const { db, org } = await allow("saque.solicitar");
    let amountCents;
    try {
      amountCents = parseReais(amount);
    } catch {
      return { ok: false as const, error: "Informe o valor, por exemplo 150,00." };
    }
    await requestWithdrawal(db, org, await loadPlatformSettings(db), { amountCents, pixKey });
    revalidatePath("/saque");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function disconnectAsaasAction() {
  try {
    const { db, org } = await allow("empresa.gravar");
    await unlinkMerchantAccount(db, org.id);
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function savePlatformAction(formData: FormData) {
  try {
    const { db, viewerEmail, userName } = await owner();
    const input = parsePlatformForm({
      environment: formData.get("environment"),
      apiKey: formData.get("apiKey") ?? "",
      webhookToken: formData.get("webhookToken") ?? "",
      fee: formData.get("fee"),
      marginPercent: formData.get("marginPercent"),
      marginFixed: formData.get("marginFixed"),
      planGestao: formData.get("planGestao"),
      planIntegrado: formData.get("planIntegrado"),
    });
    await savePlatformSettings(db, input, viewerEmail || userName);
    const connection = (await loadPlatformSettings(db)).asaasApiKeyEnc ? await connectPlatform(db) : null;
    revalidatePath("/", "layout");
    return { ok: true as const, connection };
  } catch (error) {
    return fail(error);
  }
}

// Cortesia: a empresa usa sem pagar nada. Sem data de fim, não tem prazo.
export async function grantCourtesyAction(organizationId: string, formData: FormData) {
  try {
    const { db, viewerEmail, userName } = await owner();
    const endsOn = String(formData.get("endsOn") ?? "").trim();
    await grantCourtesy(db, organizationId, endsOn === "" ? null : endsOn, viewerEmail || userName);
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function revokeCourtesyAction(organizationId: string) {
  try {
    const { db } = await owner();
    await revokeCourtesy(db, organizationId);
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function createPromotionAction(formData: FormData) {
  try {
    const { db } = await owner();
    const input = parsePromotionForm(Object.fromEntries(formData));
    await createPromotion(db, input, await loadPlatformSettings(db), todayIn("America/Sao_Paulo"));
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function endPromotionAction(id: string) {
  try {
    const { db } = await owner();
    await endPromotion(db, id, todayIn("America/Sao_Paulo"));
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// Credenciais do WhatsApp (Meta) são únicas da plataforma: só o dono grava. Campo secreto em branco mantém o valor salvo.
export async function saveWhatsAppAction(formData: FormData) {
  try {
    const { db, viewerEmail, userName } = await owner();
    await saveWhatsAppForm(
      db,
      {
        accessToken: formData.get("whatsappAccessToken") ?? "",
        phoneNumberId: formData.get("whatsappPhoneNumberId") ?? "",
        appSecret: formData.get("whatsappAppSecret") ?? "",
        verifyToken: formData.get("whatsappVerifyToken") ?? "",
      },
      viewerEmail || userName,
    );
    revalidatePath("/plataforma");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// Salvar já busca a carteira. Uma chave recusada não desfaz o salvamento, só aparece como falha da conexão.
async function connectPlatform(db: DB) {
  try {
    const result = await testPlatformConnection(db);
    return { ok: true as const, accountName: result.accountName, environment: result.environment, walletTail: result.walletId.slice(-6) };
  } catch (error) {
    return fail(error);
  }
}

// O token volta em texto puro só nesta resposta, para o dono colar no Asaas. Depois disso só existe cifrado.
export async function generateWebhookTokenAction() {
  try {
    const { db, viewerEmail, userName } = await owner();
    const token = await generateWebhookToken(db, viewerEmail || userName);
    revalidatePath("/plataforma");
    return { ok: true as const, token };
  } catch (error) {
    return fail(error);
  }
}

export async function testPlatformConnectionAction() {
  try {
    const { db } = await owner();
    const result = await connectPlatform(db);
    revalidatePath("/plataforma");
    return result;
  } catch (error) {
    return fail(error);
  }
}

export async function inviteAction(formData: FormData) {
  try {
    const session = await allow("equipe.convidar");
    await inviteMember(session.db, session.org.id, actorOf(session), {
      name: String(formData.get("name") || ""),
      email: String(formData.get("email") || ""),
      role: String(formData.get("role") || ""),
      permissions: formData.getAll("permissions").map(String),
    });
    revalidatePath("/equipe");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function updateMemberAction(memberId: string, input: { name: string; email: string; role: string; permissions?: string[] }) {
  try {
    const session = await allow("equipe.convidar");
    await updateMember(session.db, session.org.id, actorOf(session), memberId, input);
    revalidatePath("/equipe");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// Pedido do titular (LGPD, art. 18). O histórico fiscal fica e só os dados pessoais saem quando há venda ou cobrança.
export async function eraseClientAction(clientId: string) {
  try {
    const { db, org } = await allow("clientes.dados");
    const outcome = await eraseClient(db, org.id, clientId);
    revalidatePath("/clientes");
    return { ok: true as const, outcome };
  } catch (error) {
    return fail(error);
  }
}

export async function eraseLeadAction(leadId: string) {
  try {
    const { db, org } = await allow("clientes.dados");
    await eraseLead(db, org.id, leadId);
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function removeMemberAction(memberId: string) {
  try {
    const session = await allow("equipe.convidar");
    await removeMember(session.db, session.org.id, actorOf(session), memberId);
    revalidatePath("/equipe");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// Contratar leva o lojista à fatura do Asaas. Quem já tem assinatura só troca de plano, ou volta à fatura em aberto.
export async function subscribeAction(planCode: string, document: string) {
  try {
    const { db, org } = await allow("assinatura.gerir");
    if (!isPlan(planCode)) return { ok: false as const, error: "Plano inválido." };
    const choice = await choosePlan(db, org.id, planCode, { document });
    revalidatePath("/", "layout");
    return { ok: true as const, ...choice };
  } catch (error) {
    return fail(error);
  }
}

export async function payPlanAction(method: string): Promise<StartPaymentResult> {
  try {
    const { db, org } = await allow("assinatura.gerir");
    if (!isPayMethod(method)) return { ok: false, error: "Forma de pagamento inválida." };
    const origin = trustedOrigin();
    return { ok: true, view: await payPlanInvoice(db, org.id, method, { returnUrl: origin ? `${origin}/assinatura` : undefined }) };
  } catch (error) {
    return fail(error);
  }
}

export async function planPaidAction(): Promise<boolean> {
  try {
    const { db, org } = await allow("assinatura.gerir");
    return await planPaid(db, org.id);
  } catch {
    return false;
  }
}

export async function cancelPlanAction() {
  try {
    const { db, org } = await allow("assinatura.gerir");
    await cancelPlan(db, org.id);
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function issueFiscalAction(saleId: string) {
  try {
    const { db, org, role, permissions } = await allow("fiscal.emitir");
    const result = await issueFiscalDocument(db, org.id, saleId, { role, permissions });
    if (!result.ok) return result;
    revalidatePath("/fiscal");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function cancelFiscalAction(documentId: string) {
  try {
    const { db, org } = await allow("fiscal.emitir");
    await db.update(fiscalDocuments).set({ status: "cancelada" }).where(and(eq(fiscalDocuments.organizationId, org.id), eq(fiscalDocuments.id, documentId), eq(fiscalDocuments.status, "emitida")));
    revalidatePath("/fiscal");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function campaignAction(formData: FormData) {
  try {
    const { db, org } = await allow("mensagens.enviar");
    const body = String(formData.get("body") || "").trim();
    const ids = formData.getAll("clientId").map(String);
    if (body.length < 3 || ids.length === 0) return { ok: false as const, error: "Escolha clientes e escreva a mensagem. Use {nome}." };
    const selected = await db.select().from(clients).where(eq(clients.organizationId, org.id));
    const targets = selected.filter((client) => ids.includes(client.id) && client.whatsapp);
    if (targets.length === 0) return { ok: false as const, error: "Nenhum cliente com WhatsApp." };
    const campaignId = crypto.randomUUID();
    await db.insert(campaigns).values({ id: campaignId, organizationId: org.id, body, status: "na_fila", createdAt: new Date().toISOString() });
    await db.insert(campaignRecipients).values(targets.map((client) => ({
      id: crypto.randomUUID(),
      organizationId: org.id,
      campaignId,
      clientId: client.id,
      phone: client.whatsapp,
      body: body.replaceAll("{nome}", client.name),
      status: "na_fila",
    })));
    revalidatePath("/mensagens");
    return { ok: true as const, queued: targets.length };
  } catch (error) {
    return fail(error);
  }
}

export async function supportAction(formData: FormData) {
  try {
    const { db, org } = await allow("suporte.abrir");
    const contact = String(formData.get("contact") || "").trim();
    const message = String(formData.get("message") || "").trim();
    if (contact.length < 3 || message.length < 5) return { ok: false as const, error: "Informe contato e mensagem." };
    await db.insert(supportTickets).values({ id: crypto.randomUUID(), organizationId: org.id, contact, message, createdAt: new Date().toISOString() });
    revalidatePath("/ajuda");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function markReminderSentAction(chargeId: string, stage: string, sent = true) {
  try {
    const { db, org } = await allow("cobrancas.contatar");
    if (!STAGES.some((entry) => entry.stage === stage)) throw new DomainError("Etapa desconhecida.");
    if (sent) await markReminderSent(db, org.id, String(chargeId), stage as ReminderStage, new Date());
    else await unmarkReminderSent(db, org.id, String(chargeId), stage as ReminderStage);
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// O e-mail que envia é da plataforma: só o dono grava. Senha em branco mantém a salva.
export async function saveEmailAction(formData: FormData) {
  try {
    const { db, viewerEmail, userName } = await owner();
    await saveEmailForm(db, Object.fromEntries(formData), viewerEmail || userName);
    revalidatePath("/plataforma");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function testEmailAction() {
  try {
    const { db, viewerEmail } = await owner();
    await sendEmail(db, { to: viewerEmail, subject: "Teste de e-mail do RecebeFácil", text: "Se você recebeu esta mensagem, o envio de e-mail da plataforma está funcionando." });
    return { ok: true as const };
  } catch (error) {
    if (error instanceof DomainError || error instanceof AsaasError) return fail(error);
    console.error(error);
    return { ok: false as const, error: `O servidor de e-mail recusou: ${error instanceof Error ? error.message.slice(0, 160) : "erro desconhecido"}. Confira servidor, porta, e-mail e senha.` };
  }
}

export async function saveMetaSignupAction(formData: FormData) {
  try {
    const { db, viewerEmail, userName } = await owner();
    await saveSignupSettings(db, { appId: String(formData.get("appId") ?? ""), configId: String(formData.get("configId") ?? ""), appSecret: String(formData.get("appSecret") ?? "") }, viewerEmail || userName);
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// O lojista conecta o próprio número pelo cadastro incorporado da Meta. Só quem recebe online (Integrado, teste ou cortesia) usa o envio automático.
export async function connectWhatsAppAction(input: { code: string; wabaId: string; phoneNumberId: string; coexistence: boolean }) {
  try {
    const { db, org } = await allow("empresa.gravar");
    if (!(await canReceiveOnlineNow(db, org))) throw new DomainError("O envio automático pelo seu WhatsApp faz parte do plano Integrado.");
    await connectWhatsApp(db, org.id, { code: String(input.code ?? ""), wabaId: String(input.wabaId ?? ""), phoneNumberId: String(input.phoneNumberId ?? ""), coexistence: Boolean(input.coexistence) }, { fetch: globalThis.fetch });
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function disconnectWhatsAppAction() {
  try {
    const { db, org } = await allow("empresa.gravar");
    await disconnectWhatsApp(db, org.id);
    revalidatePath("/", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// Orçamentos. Quem pode criar venda pode orçar. Enviar exige plano ativo, como vender.
export async function saveQuoteAction(raw: unknown, quoteId?: string) {
  const parsed = quoteFormSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Revise os dados do orçamento." };
  try {
    const { db, org } = await allow("vendas.criar");
    const input = toQuoteInput(parsed.data);
    if (quoteId) await updateQuote(db, org.id, quoteId, input, todayIn(org.timezone));
    const id = quoteId ?? (await createQuote(db, org.id, input));
    revalidatePath("/orcamentos");
    return { ok: true as const, id };
  } catch (error) {
    return fail(error);
  }
}

// O caminho curto da tela de orçamento: guarda os itens novos no cadastro, salva e, se for para enviar, já marca como enviado e devolve o WhatsApp pronto.
export async function submitQuoteAction(raw: unknown, mode: "send" | "draft", quoteId?: string) {
  const parsed = quoteFormSchema.safeParse(raw);
  if (!parsed.success) return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Revise os dados do orçamento." };
  try {
    const { db, org } = await allow("vendas.criar");
    const result = await submitQuote(db, org, toQuoteInput(parsed.data), { quoteId, send: mode === "send", today: todayIn(org.timezone), origin: await requestOrigin() });
    revalidatePath("/orcamentos", "layout");
    return { ok: true as const, ...result };
  } catch (error) {
    return fail(error);
  }
}

export async function sendQuoteAction(quoteId: string) {
  try {
    const { db, org } = await allow("vendas.criar");
    await sendQuote(db, org, quoteId);
    revalidatePath("/orcamentos", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteQuoteAction(quoteId: string) {
  try {
    const { db, org } = await allow("vendas.criar");
    await deleteQuote(db, org.id, quoteId);
    revalidatePath("/orcamentos", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function cancelQuoteAction(quoteId: string) {
  try {
    const { db, org } = await allow("vendas.criar");
    await cancelQuote(db, org.id, quoteId);
    revalidatePath("/orcamentos", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function markQuoteFollowupSentAction(quoteId: string, stage: string, sent = true) {
  try {
    const { db, org } = await allow("vendas.criar");
    if (!FOLLOWUP_STAGES.some((entry) => entry.stage === stage)) throw new DomainError("Etapa desconhecida.");
    if (sent) await markQuoteFollowupSent(db, org.id, String(quoteId), stage as FollowupStage, new Date());
    else await unmarkQuoteFollowupSent(db, org.id, String(quoteId), stage as FollowupStage);
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function pauseQuoteFollowupAction(quoteId: string, paused: boolean) {
  try {
    const { db, org } = await allow("vendas.criar");
    await setFollowupPaused(db, org.id, quoteId, paused);
    revalidatePath("/orcamentos", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function markQuoteLostAction(quoteId: string, raw: { reason?: unknown; note?: unknown } = {}) {
  try {
    const { db, org } = await allow("vendas.criar");
    await markQuoteLost(db, org.id, quoteId, raw);
    revalidatePath("/orcamentos", "layout");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function duplicateQuoteAction(quoteId: string) {
  try {
    const { db, org } = await allow("vendas.criar");
    const id = await duplicateQuote(db, org.id, quoteId, todayIn(org.timezone));
    revalidatePath("/orcamentos");
    return { ok: true as const, id };
  } catch (error) {
    return fail(error);
  }
}

// Defesa de chargeback em 1 clique: pacote de evidências montado do que a plataforma já tem.
export async function submitDefenseAction(disputeId: string) {
  try {
    const { db, org } = await allow("saque.solicitar");
    await submitDefense(db, org.id, disputeId);
    revalidatePath("/financeiro");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}


export async function saveWhatsAppCreditsSettingsAction(formData: FormData) {
  try {
    const { db, org } = await allow("mensagens.enviar");
    const template = (name: string) => {
      const value = String(formData.get(name) || "").trim().toLowerCase();
      if (value && !/^[a-z0-9_]{1,80}$/.test(value)) throw new DomainError("Nome de template inválido: use letras minúsculas, números e _.");
      return value;
    };
    await saveWhatsAppSettings(db, org.id, {
      enabled: formData.get("enabled") === "on",
      recoveryEnabled: formData.get("recoveryEnabled") === "on",
      senderMode: formData.get("senderMode") === "lojista" ? "lojista" : "plataforma",
      templateMarketing: template("templateMarketing"),
      templateUtility: template("templateUtility"),
      templateService: template("templateService"),
      templateLanguage: String(formData.get("templateLanguage") || "pt_BR").trim() || "pt_BR",
      dailyCap: Number(formData.get("dailyCap") || 200),
    });
    revalidatePath("/mensagens");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// Pedido nasce pendente com fatura da plataforma, sem débito surpresa: crédito
// só entra após a confirmação do pagamento (webhook). Devolve o link da fatura.
export async function buyWhatsAppCreditsAction(formData: FormData) {
  try {
    const { db, org } = await allow("mensagens.enviar");
    const { orderId, charge } = await buyWhatsAppCredits(db, org.id, String(formData.get("packageCode") || ""), {
      document: String(formData.get("document") || "") || undefined,
    });
    revalidatePath("/mensagens");
    return { ok: true as const, orderId, invoiceUrl: charge.invoiceUrl, status: charge.status };
  } catch (error) {
    return fail(error);
  }
}

// Pacote Automação do mês: fatura única por competência, créditos após pagamento.
export async function buyAutomationPlanAction(formData: FormData) {
  try {
    const { db, org } = await allow("mensagens.enviar");
    const { period, charge } = await buyAutomationPlan(db, org.id, {
      document: String(formData.get("document") || "") || undefined,
    });
    revalidatePath("/mensagens");
    return { ok: true as const, period, invoiceUrl: charge.invoiceUrl, status: charge.status };
  } catch (error) {
    return fail(error);
  }
}

// Mediação de cancelamento: lojista aprova (reembolso total ou parcial pelo
// processador, com débito no ledger) ou discorda com defesa registrada. No
// arrependimento legal a discordância não trava o comprador.
export async function respondRefundAction(formData: FormData) {
  try {
    const { db, org } = await allow("pagamentos.estornar");
    const rawAmount = String(formData.get("amount") || "").trim();
    await respondRefund(db, org.id, String(formData.get("requestId") || ""), {
      action: formData.get("action") === "aprovou" ? "aprovou" : "recusou",
      note: String(formData.get("note") || ""),
      amountCents: rawAmount ? parseReais(rawAmount) : undefined,
    });
    refreshMoney();
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

export async function registerReturnAction(formData: FormData) {
  try {
    const { db, org } = await allow("pagamentos.estornar");
    await registerReturn(db, org.id, String(formData.get("requestId") || ""), {
      returned: formData.get("returned") === "sim",
      note: String(formData.get("note") || ""),
    });
    revalidatePath("/financeiro");
    return { ok: true as const };
  } catch (error) {
    return fail(error);
  }
}

// Vitrine/afiliados/anti-pirataria.
export async function requestAffiliationAction(formData: FormData) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    const link = await requestAffiliation(db, org, String(formData.get("catalogItemId") || ""));
    revalidatePath("/vitrine-painel");
    return { ok: true as const, status: link.status, code: link.code };
  } catch (error) { return fail(error); }
}
export async function decideAffiliationAction(formData: FormData) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    await decideAffiliation(db, org.id, String(formData.get("linkId") || ""), formData.get("approve") === "sim", String(formData.get("note") || ""));
    revalidatePath("/vitrine-painel");
    return { ok: true as const };
  } catch (error) { return fail(error); }
}
export async function reportDefenseAction(formData: FormData) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    await submitReportDefense(db, org.id, String(formData.get("reportId") || ""), String(formData.get("defense") || ""));
    revalidatePath("/vitrine-painel");
    return { ok: true as const };
  } catch (error) { return fail(error); }
}
export async function reportAppealAction(formData: FormData) {
  try {
    const { db, org } = await allow("catalogo.gravar");
    await submitReportAppeal(db, org.id, String(formData.get("reportId") || ""), String(formData.get("appeal") || ""));
    revalidatePath("/vitrine-painel");
    return { ok: true as const };
  } catch (error) { return fail(error); }
}
// Moderação é só do dono da plataforma; ator registrado na trilha.
export async function moderationAction(formData: FormData) {
  try {
    const session = await owner();
    const actor = session.actorEmail || "dono";
    const reportId = String(formData.get("reportId") || "");
    const action = String(formData.get("action") || "");
    if (action === "remover_cautelar") await precautionaryRemoval(session.db, reportId, actor, String(formData.get("note") || ""));
    else if (action === "procedente" || action === "improcedente")
      await decideContentReport(session.db, reportId, actor, { confirmed: action === "procedente", largeScale: formData.get("largeScale") === "sim", decision: String(formData.get("note") || "") });
    else if (action === "recurso_manter" || action === "recurso_reverter")
      await decideReportAppeal(session.db, reportId, actor, { uphold: action === "recurso_manter", decision: String(formData.get("note") || "") });
    else throw new DomainError("Ação de moderação desconhecida.");
    revalidatePath("/vitrine-painel");
    return { ok: true as const };
  } catch (error) { return fail(error); }
}
