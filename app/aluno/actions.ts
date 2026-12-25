"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { trustedOrigin } from "@/lib/app-origin";
import { authenticateBuyer, BUYER_COOKIE, buyerFromToken, consumeBuyerMagicLink, createBuyerMagicLink, createBuyerSession, endBuyerSession, setBuyerPassword, setBuyerProgress } from "@/lib/buyer";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { sendEmail } from "@/lib/mailer";
import { parseReais } from "@/lib/money";
import { requestRefund } from "@/lib/refund-queue";
import type { RefundReason } from "@/lib/refund-mediation";

async function startBuyerSession(buyerId: string) {
  const db = await getDb();
  const { token, expiresAt } = await createBuyerSession(db, buyerId);
  (await cookies()).set(BUYER_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: expiresAt });
}

export async function requestBuyerLinkAction(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const origin = trustedOrigin();
  if (origin) {
    const db = await getDb();
    const found = await createBuyerMagicLink(db, email, origin).catch(() => null);
    if (found) {
      await sendEmail(db, {
        to: found.buyer.email,
        subject: "Seu acesso aos produtos comprados",
        text: `Olá${found.buyer.name ? `, ${found.buyer.name.split(" ")[0]}` : ""}!\n\nAbra este link em até 60 minutos para entrar nos seus produtos:\n${found.link}\n\nSe não foi você, ignore este e-mail.`,
      }).catch(() => undefined);
    }
  }
  redirect("/aluno/entrar?enviado=1");
}

export async function buyerPasswordLoginAction(formData: FormData) {
  const buyer = await authenticateBuyer(await getDb(), String(formData.get("email") ?? ""), String(formData.get("senha") ?? ""));
  if (!buyer) redirect("/aluno/entrar?erro=1");
  await startBuyerSession(buyer.id);
  redirect("/aluno");
}

export async function consumeBuyerLinkAction(token: string) {
  try {
    const buyer = await consumeBuyerMagicLink(await getDb(), token);
    await startBuyerSession(buyer.id);
  } catch (error) {
    if (error instanceof DomainError) redirect("/aluno/entrar?expirou=1");
    throw error;
  }
  redirect("/aluno");
}

export async function setBuyerPasswordAction(formData: FormData) {
  const db = await getDb();
  const buyer = await buyerFromToken(db, (await cookies()).get(BUYER_COOKIE)?.value);
  if (!buyer) redirect("/aluno/entrar");
  try { await setBuyerPassword(db, buyer.id, String(formData.get("senha") ?? "")); }
  catch { redirect("/aluno?senha=erro"); }
  redirect("/aluno?senha=ok");
}

export async function toggleBuyerProgressAction(contentId: string, completed: boolean) {
  const db = await getDb();
  const buyer = await buyerFromToken(db, (await cookies()).get(BUYER_COOKIE)?.value);
  if (!buyer) redirect("/aluno/entrar");
  await setBuyerProgress(db, buyer, contentId, completed).catch(() => undefined);
  redirect("/aluno");
}

export async function buyerSignOutAction() {
  const jar = await cookies();
  await endBuyerSession(await getDb(), jar.get(BUYER_COOKIE)?.value);
  jar.delete(BUYER_COOKIE);
  redirect("/aluno/entrar");
}

// Comprador logado pede cancelamento/reembolso da própria compra paga.
// O lojista tem 24h (arrependimento legal) ou 72h úteis (garantia/defeito).
export async function requestRefundAction(formData: FormData) {
  const db = await getDb();
  const buyer = await buyerFromToken(db, (await cookies()).get(BUYER_COOKIE)?.value);
  if (!buyer) redirect("/aluno/entrar");
  const reasons: RefundReason[] = ["arrependimento", "garantia", "defeito", "politica-lojista"];
  const reason = reasons.includes(formData.get("reason") as RefundReason)
    ? (formData.get("reason") as RefundReason)
    : "arrependimento";
  const rawAmount = String(formData.get("amount") || "").trim();
  try {
    await requestRefund(db, {
      organizationId: String(formData.get("organizationId") || ""),
      chargeId: String(formData.get("chargeId") || ""),
      buyerEmail: buyer.email,
      reason,
      description: String(formData.get("description") || ""),
      amountCents: rawAmount ? parseReais(rawAmount) : undefined,
      digitalConsumed: formData.get("digitalConsumed") === "on",
    });
  } catch {
    redirect("/aluno?cancelamento=erro");
  }
  redirect("/aluno?cancelamento=ok");
}
