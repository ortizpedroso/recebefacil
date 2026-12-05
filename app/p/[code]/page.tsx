import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PagarPage, { generateMetadata as pagarMetadata } from "@/app/pagar/[token]/page";
import { tokenForShortCode } from "@/lib/pay-page";
import { shareMetadata } from "@/lib/share-metadata";

export const dynamic = "force-dynamic";

// O endereço curto mostra a mesma página do /pagar: troca o código pelo token e entrega o resto à página de sempre.
export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const token = tokenForShortCode((await params).code);
  return token ? pagarMetadata({ params: Promise.resolve({ token }) }) : shareMetadata(null, "");
}

export default async function ShortPayPage({ params }: { params: Promise<{ code: string }> }) {
  const token = tokenForShortCode((await params).code);
  if (!token) notFound();
  return PagarPage({ params: Promise.resolve({ token }) });
}
