import type { Metadata } from "next";
import "./globals.css";

const description = "Venda, mande o link de pagamento pelo WhatsApp e acompanhe quem pagou e quem está atrasado.";

export const metadata: Metadata = {
  ...(process.env.NEXT_PUBLIC_SITE_URL ? { metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL) } : {}),
  title: { default: "RecebeFácil", template: "%s · RecebeFácil" },
  description,
  applicationName: "RecebeFácil",
  openGraph: { type: "website", locale: "pt_BR", siteName: "RecebeFácil", title: "RecebeFácil", description },
  twitter: { card: "summary", title: "RecebeFácil", description },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;500;600;700&family=Poppins:wght@500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>{children}</body>
    </html>
  );
}
