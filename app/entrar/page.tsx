import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser, signedInDestination } from "@/lib/current-user";
import { AuthForm, AuthPage } from "@/components/auth-form";
import { signInAction } from "./actions";

export const metadata: Metadata = { title: "Entrar", robots: { index: false, follow: true } };

export default async function EntrarPage({ searchParams }: { searchParams: Promise<{ plano?: string; expirou?: string }> }) {
  const params = await searchParams;
  if (await currentUser()) redirect(signedInDestination(params.plano));
  return (
    <AuthPage title="Entrar" hint={params.expirou ? "Sua sessão expirou. Entre de novo para continuar." : "Acesse suas vendas e cobranças."}>
      <AuthForm mode="entrar" action={signInAction} />
    </AuthPage>
  );
}
