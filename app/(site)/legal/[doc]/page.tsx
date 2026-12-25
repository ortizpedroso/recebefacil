import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalPage } from "@/components/legal-page";
import { PRIVACY, SHOWCASE_TERMS, TERMS } from "@/lib/legal";

// Quem não entrou chega aqui por /termos e /privacidade (ver proxy.ts). Quem entrou vê os mesmos textos dentro do painel.
const DOCUMENTS = { termos: TERMS, privacidade: PRIVACY, vitrine: SHOWCASE_TERMS };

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
    <main className="flex-1 bg-slate-50">
      <div className="mx-auto w-full max-w-3xl space-y-4 px-5 py-8">
        <h1 className="text-2xl font-bold">{document.title}</h1>
        <LegalPage document={document} />
      </div>
    </main>
  );
}
