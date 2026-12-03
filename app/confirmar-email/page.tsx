import type { Metadata } from "next";
import Link from "next/link";
import { AuthPage } from "@/components/auth-form";
import { buttonClass } from "@/components/ui";
import { confirmEmail } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";

export const metadata: Metadata = { title: "Confirmar e-mail", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ConfirmarEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  let message = "Link incompleto. Peça um novo no painel.";
  let ok = false;
  if (token) {
    try {
      await confirmEmail(await getDb(), token);
      ok = true;
      message = "Pronto. Seu e-mail está confirmado.";
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      message = error.message;
    }
  }
  return (
    <AuthPage title={ok ? "E-mail confirmado" : "Não deu para confirmar"} hint={message}>
      <Link href="/" className={`${buttonClass} w-full`}>
        Ir para o painel
      </Link>
    </AuthPage>
  );
}
