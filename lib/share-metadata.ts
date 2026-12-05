import type { Metadata } from "next";
import type { ShareInfo } from "./pay-page";

const BRAND_IMAGE = "/og-recebefacil.png";
const robots = { index: false, follow: false };

// Prévia do link no WhatsApp: o logo da empresa se ela tem, senão a marca do RecebeFácil. A imagem precisa de endereço absoluto.
export function shareMetadata(info: ShareInfo | null, origin: string): Metadata {
  if (!info) return { title: "Seu pagamento", robots };
  const title = `Pagamento para ${info.company}`;
  const image = info.hasLogo && info.code ? `${origin}/p/${info.code}/logo` : `${origin}${BRAND_IMAGE}`;
  return {
    title,
    description: info.description,
    robots,
    openGraph: { type: "website", locale: "pt_BR", siteName: "RecebeFácil", title, description: info.description, images: [{ url: image, alt: info.company }] },
    twitter: { card: "summary", title, description: info.description, images: [image] },
  };
}
