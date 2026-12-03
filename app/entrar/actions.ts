"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { authenticate, createSession, createUser, endSession, ownerCodeOk, SESSION_COOKIE, type User } from "@/lib/auth";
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
    user = await createUser(await getDb(), { name, email, password: text(form, "senha") });
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, email, name };
    throw error;
  }
  await startSession(user);
  redirect("/");
}

export async function signOutAction() {
  const jar = await cookies();
  await endSession(await getDb(), jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  redirect("/entrar");
}
