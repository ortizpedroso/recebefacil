import { cookies } from "next/headers";
import { SESSION_COOKIE, userFromToken } from "./auth";
import { getDb } from "./db";

export async function currentUser() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return token ? userFromToken(await getDb(), token) : null;
}

// Quem já entrou e abre Entrar ou Criar conta vai direto ao destino.
export function signedInDestination(plano: string | string[] | undefined): string {
  return plano === "gestao" || plano === "integrado" ? `/assinatura?plano=${plano}` : "/";
}
