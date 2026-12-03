import type { Metadata } from "next";
import Link from "next/link";
import { AuthPage } from "@/components/auth-form";
import { NewPasswordForm } from "@/components/reset-forms";

export const metadata: Metadata = { title: "Senha nova", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function RedefinirSenhaPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <AuthPage title="Crie uma senha nova" hint="Depois de salvar, você já entra na sua conta.">
      {token ? <NewPasswordForm token={token} /> : <p className="text-sm text-slate-700">Link incompleto. <Link href="/esqueci-senha" className="font-semibold text-teal-800 underline">Pedir outro link</Link></p>}
    </AuthPage>
  );
}
