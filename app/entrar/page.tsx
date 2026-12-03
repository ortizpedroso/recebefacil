import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser, signedInDestination } from "@/lib/current-user";
import { AuthForm, AuthPage } from "@/components/auth-form";
import { signInAction } from "./actions";

export const metadata: Metadata = { title: "Entrar", robots: { index: false, follow: true } };

export default async function EntrarPage({ searchParams }: { searchParams: Promise<{ plano?: string }> }) {
  if (await currentUser()) redirect(signedInDestination((await searchParams).plano));
  return (
    <AuthPage title="Entrar" hint="Acesse suas vendas e cobranças.">
      <AuthForm mode="entrar" action={signInAction} />
    </AuthPage>
  );
}
