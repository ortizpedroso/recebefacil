"use server";

import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { authenticate, createEmailVerification, createPasswordReset, createSession, createUser, endSession, isOwnerEmail, ownerCodeOk, resetEmailText, resetPassword, SESSION_COOKIE, userFromToken, verifyEmailText, type User } from "@/lib/auth";
import { requireSession } from "@/lib/session";
import { logError } from "@/lib/log";
import { EMAIL_NOT_CONFIGURED, sendEmail } from "@/lib/mailer";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { allowSubmission } from "@/lib/rate-limit";

export type AuthState = { error: string; email: string; name: string };

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

async function clientIp(): Promise<string> {
  const list = await headers();
  return (list.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim()).filter(Boolean).at(-1) ?? "desconhecido";
}

async function startSession(user: User) {
  const db = await getDb();
  const { token, expiresAt } = await createSession(db, user.id);
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: expiresAt });
}

export async function signInAction(_: AuthState, form: FormData): Promise<AuthState> {
  const email = text(form, "email");
  if (!allowSubmission(`entrar:${await clientIp()}`)) return { error: "Muitas tentativas. Espere uma hora e tente de novo.", email, name: "" };
  const user = await authenticate(await getDb(), email, text(form, "senha"));
  if (!user) return { error: "E-mail ou senha não conferem.", email, name: "" };
  await startSession(user);
  redirect("/");
}

export async function signUpAction(_: AuthState, form: FormData): Promise<AuthState> {
  const email = text(form, "email");
  const name = text(form, "nome");
  if (!allowSubmission(`criar:${await clientIp()}`)) return { error: "Muitas contas criadas daqui. Espere uma hora e tente de novo.", email, name };
  if (!ownerCodeOk(email, text(form, "codigo"))) return { error: "Este e-mail é reservado. Informe o código do dono da plataforma.", email, name };
  let user: User;
  try {
    // E-mail da lista de donos só chega aqui com o código certo, que prova a posse tanto quanto o link.
    user = await createUser(await getDb(), { name, email, password: text(form, "senha"), verified: isOwnerEmail(email) });
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, email, name };
    throw error;
  }
  await startSession(user);
  if (!user.emailVerified) after(() => sendVerification(user));
  redirect("/");
}

// Sem SMTP configurado ou sem origem confiável, a conta segue funcionando; só não chega o link. O painel oferece reenviar.
async function sendVerification(user: User): Promise<void> {
  const origin = trustedOrigin();
  if (!origin) return;
  const db = await getDb();
  try {
    const link = await createEmailVerification(db, user, origin);
    await sendEmail(db, { to: user.email, subject: "Confirme seu e-mail no RecebeFácil", text: verifyEmailText(user.name, link) });
  } catch (error) {
    if (!(error instanceof DomainError && error.message === EMAIL_NOT_CONFIGURED)) await logError(db, null, "confirmar-email", error).catch(() => undefined);
  }
}

export async function resendVerificationAction(): Promise<{ ok: boolean; error?: string }> {
  const session = await requireSession();
  if (session.publicDemo || session.emailVerified) return { ok: true };
  if (!(await allowSubmission(`confirmar:${session.viewerEmail}`))) return { ok: false, error: "Você já pediu um link há pouco. Confira a caixa de spam." };
  const user = await userFromToken(session.db, (await cookies()).get(SESSION_COOKIE)?.value);
  if (user) after(() => sendVerification(user));
  return { ok: true };
}

export async function signOutAction() {
  const jar = await cookies();
  await endSession(await getDb(), jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  redirect("/entrar");
}

// O link do e-mail usa só a origem configurada no servidor. O cabeçalho Host vem de quem pede e poderia mandar o token
// para outro site.
function trustedOrigin(): string | null {
  const configured = process.env.APP_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured;
  return process.env.NODE_ENV === "production" ? null : "http://localhost:3000";
}

export type ResetRequestState = { error: string; sent: boolean; email: string };

export async function requestResetAction(_: ResetRequestState, form: FormData): Promise<ResetRequestState> {
  const email = text(form, "email");
  if (!allowSubmission(`senha:${await clientIp()}`)) return { error: "Muitos pedidos. Espere uma hora e tente de novo.", sent: false, email };
  const origin = trustedOrigin();
  if (!origin) return { error: "A recuperação de senha ainda não está disponível. Fale com o suporte.", sent: false, email };
  const db = await getDb();
  try {
    const reset = await createPasswordReset(db, email, origin);
    if (reset) await sendEmail(db, { to: reset.user.email, subject: "Trocar a senha do RecebeFácil", text: resetEmailText(reset.user.name, reset.link) });
  } catch (error) {
    if (error instanceof DomainError && error.message === EMAIL_NOT_CONFIGURED) {
      return { error: "A recuperação de senha ainda não está disponível. Fale com o suporte.", sent: false, email };
    }
    await logError(db, null, "senha", error).catch(() => undefined);
  }
  return { error: "", sent: true, email };
}

export async function resetPasswordAction(token: string, _: AuthState, form: FormData): Promise<AuthState> {
  let user: User;
  try {
    user = await resetPassword(await getDb(), token, text(form, "senha"));
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, email: "", name: "" };
    throw error;
  }
  await startSession(user);
  redirect("/");
}
