import type { Metadata } from "next";
import { AuthPage } from "@/components/auth-form";
import { RequestResetForm } from "@/components/reset-forms";

export const metadata: Metadata = { title: "Esqueci a senha", robots: { index: false, follow: false } };

export default function EsqueciSenhaPage() {
  return (
    <AuthPage title="Esqueci a senha" hint="Mandamos um link para você criar uma senha nova.">
      <RequestResetForm />
    </AuthPage>
  );
}
