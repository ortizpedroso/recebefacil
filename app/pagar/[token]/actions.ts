"use server";

import { headers } from "next/headers";
import { AsaasError } from "@/lib/asaas";
import { isPayMethod, NeedsDocumentError, startCheckout, type CheckoutView } from "@/lib/asaas-checkout";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { createLead, type LeadResult } from "@/lib/lead";
import { submitBuyerForm, type BuyerResult } from "@/lib/pay-buyer";
import { findLinkProduct, productIdOf } from "@/lib/pay-page";
import { verifyToken } from "@/lib/secret";

export type StartPaymentResult = { ok: true; view: CheckoutView } | { ok: false; error: string; needsDocument?: boolean };

// Endereço público: quem conhece o link assinado pode gerar o pagamento daquela cobrança, e mais nada. Cartão nunca passa por aqui.
export async function startPaymentAction(token: string, method: string, document: string): Promise<StartPaymentResult> {
  const chargeId = verifyToken(token);
  if (!chargeId || !isPayMethod(method)) return { ok: false, error: "Este link de pagamento não é válido." };
  try {
    const view = await startCheckout(await getDb(), { chargeId, method, document });
    return { ok: true, view };
  } catch (error) {
    if (error instanceof NeedsDocumentError) return { ok: false, error: error.message, needsDocument: true };
    if (error instanceof DomainError || error instanceof AsaasError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível gerar o pagamento agora. Tente de novo em instantes." };
  }
}

// O IP vem do proxy. Sem proxy confiável na frente, qualquer cabeçalho é forjável, então o limite é melhor esforço.
async function clientIp(): Promise<string> {
  const list = await headers();
  const forwarded = (list.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  return forwarded.at(-1) ?? "desconhecido";
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const INVALID_LINK = "Este link de pagamento não é válido.";

// Formulário de compra. O produto sai do token assinado: o corpo nunca informa qual produto nem qual empresa.
export async function submitBuyerAction(token: string, raw: { nome?: unknown; whatsapp?: unknown; document?: unknown; installments?: unknown }): Promise<BuyerResult> {
  const catalogItemId = productIdOf(String(token));
  if (!catalogItemId) return { ok: false, error: INVALID_LINK };
  // O número de parcelas segue como veio (undefined = à vista): quem valida inteiro e máximo é o servidor, contra o produto.
  const installments = (raw?.installments ?? undefined) as number | undefined;
  try {
    return await submitBuyerForm(await getDb(), { nome: text(raw?.nome), whatsapp: text(raw?.whatsapp), document: text(raw?.document), catalogItemId, installments }, { ip: await clientIp() });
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
