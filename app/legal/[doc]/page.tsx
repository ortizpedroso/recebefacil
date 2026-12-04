import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackToTop } from "@/components/back-to-top";
import { LegalPage } from "@/components/legal-page";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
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
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-5 py-8">
        <h1 className="text-2xl font-bold">{document.title}</h1>
        <LegalPage document={document} />
      </main>
      <SiteFooter />
      <BackToTop />
    </div>
  );
}
