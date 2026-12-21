import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/current-user";
import { AuthForm, AuthPage } from "@/components/auth-form";
import { signUpAction } from "../../entrar/actions";

// Rota própria do dono da plataforma, sem link no site: o cadastro público não
// expõe campo de administrador nem código (fundação de confiança, spec v2).
export const metadata: Metadata = { title: "Criar conta do dono", robots: { index: false, follow: false } };

export default async function DonoCriarContaPage() {
  if (await currentUser()) redirect("/");
  return (
    <AuthPage title="Conta do dono da plataforma" hint="Use o e-mail reservado e o código do dono.">
      <AuthForm mode="criar" action={signUpAction} ownerCode />
    </AuthPage>
  );
}
