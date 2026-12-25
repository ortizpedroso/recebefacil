import Link from "next/link";
import { Logo } from "@/components/logo";
import { buttonClass } from "@/components/ui";
import { COMPANY_CNPJ, CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/contact";
import { WhatsAppButton } from "@/components/whatsapp-button";
import { hasSessionCookie } from "@/lib/session";

// Para quem está logado, "/" é o painel. O site fica em /conheca, e o atalho de conta leva de volta ao painel.
async function siteHome() {
  return (await hasSessionCookie()) ? "/conheca" : "/";
}

// Topo e rodapé das páginas públicas: a landing e os textos legais.
export async function SiteHeader() {
  const home = await siteHome();
  return (
    <header className="sticky top-0 z-30 border-b border-slate-100 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-5">
        <Logo href={home} />
        <nav aria-label="Conta" className="flex items-center gap-1 text-sm font-semibold sm:gap-3">
          <a href={`${home}#planos`} className="hidden rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-50 sm:inline-flex">
            Planos
          </a>
          {home === "/" ? (
            <>
              <Link href="/entrar" className="hidden min-h-11 items-center rounded-lg px-2 text-slate-700 hover:bg-slate-50 min-[360px]:inline-flex sm:px-3">
                Entrar
              </Link>
              <Link href="/criar-conta" className={`${buttonClass} whitespace-nowrap`}>
                Criar conta
              </Link>
            </>
          ) : (
            <a href="/" className={`${buttonClass} whitespace-nowrap`}>
              Ir para o painel
            </a>
          )}
        </nav>
      </div>
    </header>
  );
}

const footerLink = "inline-flex min-h-11 items-center hover:text-slate-900 hover:underline sm:min-h-0";
const footerTitle = "text-xs font-semibold uppercase tracking-wider text-teal-800";

export async function SiteFooter() {
  const home = await siteHome();
  const loggedIn = home !== "/";
  return (
    <footer className="border-t border-teal-100 bg-teal-50/60">
      <div className="mx-auto grid max-w-6xl gap-8 px-5 py-10 text-sm text-slate-600 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
        <div className="space-y-3 sm:col-span-2 lg:col-span-1">
          <Logo />
          <p className="max-w-xs text-left">Cobre pelo WhatsApp, receba no Pix e saiba quem já pagou.</p>
        </div>
        <nav aria-label="Produto" className="flex flex-col gap-1 sm:gap-2">
          <p className={footerTitle}>Produto</p>
          {loggedIn ? <a className={footerLink} href="/">Painel</a> : <Link className={footerLink} href="/criar-conta">Criar conta grátis</Link>}
          <a className={footerLink} href={`${home}#planos`}>Planos</a>
          <Link className={footerLink} href="/vitrine">Vitrine</Link>
          <Link className={footerLink} href="/simulador">Simulador de taxas</Link>
          <Link className={footerLink} href="/transparencia">Transparência</Link>
          {loggedIn ? null : <Link className={footerLink} href="/entrar">Entrar</Link>}
        </nav>
        <nav aria-label="Empresa" className="flex flex-col gap-1 sm:gap-2">
          <p className={footerTitle}>Empresa</p>
          <Link className={footerLink} href="/termos">Termos de uso</Link>
          <Link className={footerLink} href="/privacidade">Privacidade</Link>
          <a className={footerLink} href="https://inovesw.com.br/" target="_blank" rel="noopener noreferrer">InoveSw</a>
        </nav>
        <div className="flex flex-col items-start gap-2">
          <p className={footerTitle}>Contato</p>
          <a className={`${footerLink} font-semibold text-teal-800 underline underline-offset-2`} href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>
          <WhatsAppButton />
        </div>
      </div>
      <div className="border-t border-teal-100">
        <p className="mx-auto max-w-6xl px-5 py-4 text-xs text-slate-500">
          © {new Date().getFullYear()} RecebeFácil. CNPJ {COMPANY_CNPJ}. Um produto da{" "}
          <a href="https://inovesw.com.br/" target="_blank" rel="noopener noreferrer" className="hover:text-slate-900">
            InoveSw
          </a>
          .
        </p>
      </div>
    </footer>
  );
}
