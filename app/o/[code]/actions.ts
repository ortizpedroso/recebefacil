"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/client-ip";
import { todayIn } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { logWarning } from "@/lib/log";
import { notifyAdjustment, notifyDecline, sendQuoteMails } from "@/lib/quote-notify";
import { approveQuote, declineQuote, markViewed, quoteOrganization, requestAdjustment, saveQuoteDocument } from "@/lib/quotes";
import { readShortCode } from "@/lib/short-link";
import { chargeLink } from "@/lib/short-link";
import { requestOrigin } from "@/lib/pay-link";
import { acceptedName } from "@/lib/quote";
import { charges } from "@/lib/schema";
import { and, asc, eq } from "drizzle-orm";

function quoteIdOf(code: string) {
  const target = readShortCode(code);
  return target?.kind === "quote" ? target.id : null;
}

export type ApproveResult = { ok: true; payHref: string | null; sentence: string; totalCents: number } | { ok: false; error: string };

// Endereço público: o link assinado vale para aquele orçamento e mais nada. O preço nunca vem daqui, só os itens marcados.
export async function approveQuoteAction(code: string, chosenIds: string[], name: string, revision: number, contact?: { phone: string; email: string }): Promise<ApproveResult> {
  const id = quoteIdOf(code);
  if (!id) return { ok: false, error: "Este link de orçamento não é válido." };
  try {
    const db = await getDb();
    const organization = await quoteOrganization(db, id);
    const agent = (await headers()).get("user-agent") ?? "";
    const result = await approveQuote(db, id, { chosenIds, name: acceptedName(name), revision, contact, ip: (await clientIp()) ?? "", agent, today: todayIn(organization.timezone) });
    // O cliente aprovou: segue direto para pagar o que vence agora. Se nada vence agora, só recebe o combinado.
    let payHref: string | null = null;
    if (result.plan.dueNowCents > 0) {
      const [first] = await db.select({ id: charges.id }).from(charges).where(and(eq(charges.organizationId, organization.id), eq(charges.saleId, result.saleId))).orderBy(asc(charges.dueOn), asc(charges.amountCents));
      if (first) payHref = chargeLink(await requestOrigin(), first.id);
    }
    // Se nada vence antes da entrega, a confirmação sai agora. O que falhar aqui o agendador tenta de novo.
    if (!result.already && result.plan.dueNowCents === 0) await sendQuoteMails(db).catch((error) => logWarning("orcamento.email", error));
    return { ok: true, payHref, sentence: result.sentence, totalCents: result.totalCents };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível aprovar agora. Tente de novo em instantes." };
  }
}

// O pedido fica salvo antes de qualquer aviso. O e-mail ao profissional é um extra: se falhar, o pedido continua no painel dele.
export async function requestAdjustmentAction(code: string, note: string): Promise<{ ok: boolean; error?: string }> {
  const id = quoteIdOf(code);
  if (!id) return { ok: false, error: "Este link de orçamento não é válido." };
  try {
    const db = await getDb();
    await requestAdjustment(db, id, note);
    await notifyAdjustment(db, id).catch((error) => logWarning("orcamento.ajuste", error));
    return { ok: true };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível enviar agora. Tente de novo em instantes." };
  }
}

export async function saveQuoteDocumentAction(code: string, document: string): Promise<{ ok: boolean; error?: string }> {
  const id = quoteIdOf(code);
  if (!id) return { ok: false, error: "Este link de orçamento não é válido." };
  try {
    await saveQuoteDocument(await getDb(), id, document);
    return { ok: true };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível salvar agora." };
  }
}

// A recusa fica salva antes do aviso. O e-mail à empresa é um extra: se falhar, a recusa continua no painel.
export async function declineQuoteAction(code: string, raw: { reason?: unknown; note?: unknown } = {}): Promise<{ ok: boolean; error?: string }> {
  const id = quoteIdOf(code);
  if (!id) return { ok: false, error: "Este link de orçamento não é válido." };
  try {
    const db = await getDb();
    const changed = await declineQuote(db, id, raw);
    if (changed) await notifyDecline(db, id, { origin: await requestOrigin() }).catch((error) => logWarning("orcamento.recusa", error));
    return { ok: true };
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    console.error(error);
    return { ok: false, error: "Não foi possível concluir agora." };
  }
}

// Chamada do navegador depois que a página abre. O rastreador de links do WhatsApp não roda JavaScript e não conta como visita.
export async function viewQuoteAction(code: string): Promise<void> {
  const id = quoteIdOf(code);
  if (id) await markViewed(await getDb(), id).catch(() => undefined);
}
