import { BackToTop } from "@/components/back-to-top";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

// Topo e rodapé de todas as páginas públicas do site. Página nova do site entra nesta pasta e já sai com os dois.
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <SiteHeader />
      {children}
      <SiteFooter />
      <BackToTop />
    </div>
  );
}
