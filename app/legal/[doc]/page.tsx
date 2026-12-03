import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackToTop } from "@/components/back-to-top";
import { LegalPage } from "@/components/legal-page";
import { Logo } from "@/components/logo";
import { buttonClass } from "@/components/ui";
import { PRIVACY, TERMS } from "@/lib/legal";

// Quem não entrou chega aqui por /termos e /privacidade (ver proxy.ts). Quem entrou vê os mesmos textos dentro do painel.
const DOCUMENTS = { termos: TERMS, privacidade: PRIVACY };

export function generateStaticParams() {
  return Object.keys(DOCUMENTS).map((doc) => ({ doc }));
}

export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }): Promise<Metadata> {
  const document = DOCUMENTS[(await params).doc as keyof typeof DOCUMENTS];
  return document ? { title: document.title } : {};
}

export default async function PublicLegalPage({ params }: { params: Promise<{ doc: string }> }) {
  const document = DOCUMENTS[(await params).doc as keyof typeof DOCUMENTS];
  if (!document) notFound();
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-5 py-3">
          <Logo />
          <Link href="/criar-conta" className={`${buttonClass} whitespace-nowrap`}>
            Criar conta
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-5 py-8">
        <h1 className="text-2xl font-bold">{document.title}</h1>
        <LegalPage document={document} />
      </main>
      <BackToTop />
    </div>
  );
}
