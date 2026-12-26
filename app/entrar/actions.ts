"use server";

import { cookies } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { authenticate, createEmailVerification, createPasswordReset, normalizeEmail, createSession, createUser, endSession, isOwnerEmail, ownerCodeOk, resetEmailText, resetPassword, SESSION_COOKIE, userFromToken, verifyEmailText, type User } from "@/lib/auth";
import { requireSession } from "@/lib/session";
import { logError } from "@/lib/log";
import { EMAIL_NOT_CONFIGURED, sendEmail } from "@/lib/mailer";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { trustedOrigin } from "@/lib/app-origin";
import { clientIp } from "@/lib/client-ip";
import { headers } from "next/headers";
import { acceptanceComplete, recordAcceptance } from "@/lib/acceptance";
import { emailView } from "@/lib/mailer";
import { loadPlatformSettings } from "@/lib/platform-settings";
import { allowAttempt, recentAttempts, recordAttempt, RESET_ACCOUNT, RESET_IP, SIGN_IN_ACCOUNT, SIGN_IN_IP, SIGN_UP_IP, VERIFY_ACCOUNT } from "@/lib/rate-limit";

export type AuthState = { error: string; email: string; name: string };

const text = (form: FormData, key: string) => String(form.get(key) ?? "");


async function startSession(user: User) {
  const db = await getDb();
  const { token, expiresAt } = await createSession(db, user.id);
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: expiresAt });
}

export async function signInAction(_: AuthState, form: FormData): Promise<AuthState> {
  const email = text(form, "email");
  const db = await getDb();
  const ip = await clientIp();
  const account = `entrar:conta:${normalizeEmail(email)}`;
  if (ip && !(await allowAttempt(db, `entrar:ip:${ip}`, SIGN_IN_IP))) return { error: "Muitas tentativas. Espere uma hora e tente de novo.", email, name: "" };
  // Só a senha errada conta para a conta: quem acerta não chega perto do limite.
  if ((await recentAttempts(db, account, SIGN_IN_ACCOUNT)) >= SIGN_IN_ACCOUNT.limit) {
    return { error: "Muitas tentativas nesta conta. Espere 15 minutos ou use Esqueci a senha.", email, name: "" };
  }
  const user = await authenticate(db, email, text(form, "senha"));
  if (!user) {
    await recordAttempt(db, account);
    return { error: "E-mail ou senha não conferem.", email, name: "" };
  }
  await startSession(user);
  redirect("/");
}

export async function signUpAction(_: AuthState, form: FormData): Promise<AuthState> {
  const email = text(form, "email");
  const name = text(form, "nome");
  const ip = await clientIp();
  if (ip && !(await allowAttempt(await getDb(), `criar:ip:${ip}`, SIGN_UP_IP))) return { error: "Muitas contas criadas daqui. Espere uma hora e tente de novo.", email, name };
  if (!acceptanceComplete(form)) return { error: "Confirme cada uma das 6 regras para criar a conta.", email, name };
  if (!ownerCodeOk(email, text(form, "codigo"))) return { error: "Este e-mail é reservado. Informe o código do dono da plataforma.", email, name };
  let user: User;
  try {
    // E-mail da lista de donos só chega aqui com o código certo, que prova a posse tanto quanto o link.
    user = await createUser(await getDb(), { name, email, password: text(form, "senha"), verified: isOwnerEmail(email) });
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, email, name };
    throw error;
  }
  await recordAcceptance(await getDb(), { userId: user.id, email: user.email, ip: ip ?? "", userAgent: (await headers()).get("user-agent") ?? "" });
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
  if (!(await allowAttempt(session.db, `confirmar:${session.viewerEmail}`, VERIFY_ACCOUNT))) return { ok: false, error: "Você já pediu um link há pouco. Confira a caixa de spam." };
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

export type ResetRequestState = { error: string; sent: boolean; email: string };

export async function requestResetAction(_: ResetRequestState, form: FormData): Promise<ResetRequestState> {
  const email = text(form, "email");
  const db = await getDb();
  const ip = await clientIp();
  if (ip && !(await allowAttempt(db, `senha:ip:${ip}`, RESET_IP))) return { error: "Muitos pedidos. Espere uma hora e tente de novo.", sent: false, email };
  const origin = trustedOrigin();
  if (!origin || !emailView(await loadPlatformSettings(db)).configured) {
    return { error: "A recuperação de senha ainda não está disponível. Fale com o suporte.", sent: false, email };
  }
  // Tudo o que depende de a conta existir roda depois da resposta: com ou sem conta, ela sai no mesmo tempo.
  after(async () => {
    try {
      if (!(await allowAttempt(db, `senha:conta:${normalizeEmail(email)}`, RESET_ACCOUNT))) return;
      const reset = await createPasswordReset(db, email, origin);
      if (reset) await sendEmail(db, { to: reset.user.email, subject: "Trocar a senha do RecebeFácil", text: resetEmailText(reset.user.name, reset.link) });
    } catch (error) {
      await logError(db, null, "senha", error).catch(() => undefined);
    }
  });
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
