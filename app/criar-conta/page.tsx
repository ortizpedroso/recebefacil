import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser, signedInDestination } from "@/lib/current-user";
import { AuthForm, AuthPage } from "@/components/auth-form";
import { signUpAction } from "../entrar/actions";

export const metadata: Metadata = {
  title: "Criar conta grátis",
  description: "Cadastre o que você vende, mande o link pelo WhatsApp e receba por Pix, boleto ou cartão. 14 dias grátis.",
};

export default async function CriarContaPage({ searchParams }: { searchParams: Promise<{ plano?: string }> }) {
  if (await currentUser()) redirect(signedInDestination((await searchParams).plano));
  return (
    <AuthPage title="Comece a cobrar hoje" hint="14 dias grátis. Sem cartão de crédito.">
      <AuthForm mode="criar" action={signUpAction} />
    </AuthPage>
  );
}
