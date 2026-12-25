"use server";

import { AsaasError } from "@/lib/asaas";
import { trustedOrigin } from "@/lib/app-origin";
import { isPayMethod, NeedsDocumentError, startCheckout, type StartPaymentResult } from "@/lib/asaas-checkout";
import { clientIp } from "@/lib/client-ip";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { createLead, type LeadResult } from "@/lib/lead";
import { submitBuyerForm, type BuyerResult } from "@/lib/pay-buyer";
import { findLinkProduct, offerIdOf, productIdOf } from "@/lib/pay-page";
import { payState } from "@/lib/pay-status";
import { verifyToken } from "@/lib/secret";
import { acceptPostPurchase } from "@/lib/post-purchase";

// Endereço público: quem conhece o link assinado pode gerar o pagamento daquela cobrança, e mais nada. Cartão nunca passa por aqui.
export async function startPaymentAction(token: string, method: string, document: string): Promise<StartPaymentResult> {
  const chargeId = verifyToken(token);
  if (!chargeId || !isPayMethod(method)) return { ok: false, error: "Este link de pagamento não é válido." };
  try {
    const origin = trustedOrigin();
    const view = await startCheckout(await getDb(), { chargeId, method, document, returnUrl: origin ? `${origin}/pagar/${token}` : undefined });
    return { ok: true, view };
  } catch (error) {
    if (error instanceof NeedsDocumentError) return { ok: false, error: error.message, needsDocument: true };
    if (error instanceof DomainError || error instanceof AsaasError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível gerar o pagamento agora. Tente de novo em instantes." };
  }
}

// A tela do Pix pergunta aqui a cada poucos segundos se o pagamento já entrou.
export async function payStatusAction(token: string): Promise<boolean> {
  const chargeId = verifyToken(token);
  if (!chargeId) return false;
  try {
    return (await payState(await getDb(), chargeId)) === "paid";
  } catch {
    return false;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID_LINK = "Este link de pagamento não é válido.";

// Formulário de compra. O produto sai do token assinado: o corpo nunca informa qual produto nem qual empresa.
export async function submitBuyerAction(token: string, raw: { nome?: unknown; email?: unknown; whatsapp?: unknown; document?: unknown; installments?: unknown; bump?: unknown; bumpIds?: unknown; couponCode?: unknown; utm?: unknown; affiliateCode?: unknown }): Promise<BuyerResult> {
  const catalogItemId = productIdOf(String(token));
  if (!catalogItemId) return { ok: false, error: INVALID_LINK };
  // O número de parcelas segue como veio (undefined = à vista): quem valida inteiro e máximo é o servidor, contra o produto.
  const installments = (raw?.installments ?? undefined) as number | undefined;
  try {
    return await submitBuyerForm(await getDb(), { nome: text(raw?.nome), email: text(raw?.email), whatsapp: text(raw?.whatsapp), document: text(raw?.document), catalogItemId, installments, bump: raw?.bump === true, bumpIds: Array.isArray(raw?.bumpIds) ? raw.bumpIds.filter((x): x is string => typeof x === "string") : [], offerId: offerIdOf(String(token)), couponCode: text(raw?.couponCode), utm: raw?.utm, affiliateCode: text(raw?.affiliateCode) }, { ip: await clientIp() });
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível concluir agora. Tente de novo em instantes." };
  }
}

// Formulário de interesse (imóvel). Produto e empresa saem do token, nunca do corpo.
export async function submitLeadAction(token: string, raw: { nome?: unknown; whatsapp?: unknown; mensagem?: unknown }): Promise<LeadResult> {
  const productId = productIdOf(String(token));
  if (!productId) return { ok: false, error: INVALID_LINK };
  try {
    const db = await getDb();
    const product = await findLinkProduct(db, productId);
    if (!product) return { ok: false, error: INVALID_LINK };
    return await createLead(db, { nome: text(raw?.nome), whatsapp: text(raw?.whatsapp), mensagem: text(raw?.mensagem), organizationId: product.organizationId, catalogItemId: product.id }, { ip: await clientIp() });
  } catch (error) {
    console.error(error);
    return { ok: false, error: "Não foi possível concluir agora. Tente de novo em instantes." };
  }
}

// Upsell/downsell 1 clique: aceite explícito cria nova cobrança vinculada; recusa é só link na tela.
export async function acceptPostPurchaseAction(token: string, stage: string): Promise<{ ok: true; chargeToken: string } | { ok: false; error: string }> {
  const chargeId = verifyToken(token);
  if (!chargeId || (stage !== "upsell" && stage !== "downsell")) return { ok: false, error: INVALID_LINK };
  try { return { ok: true, ...(await acceptPostPurchase(await getDb(), chargeId, stage)) }; }
  catch (error) { if (error instanceof DomainError) return { ok: false, error: error.message }; console.error(error); return { ok: false, error: "Não foi possível concluir agora." }; }
}
