import Link from "next/link";
import { Logo } from "@/components/logo";
import { buttonClass } from "@/components/ui";
import { CONTACT_EMAIL, CONTACT_MAILTO, CONTACT_PHONE, CONTACT_WHATSAPP } from "@/lib/contact";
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
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
        <Logo href={home} />
        <nav aria-label="Conta" className="flex items-center gap-1 text-sm font-semibold sm:gap-3">
          <a href={`${home}#planos`} className="hidden rounded-lg px-3 py-2 text-slate-700 hover:bg-slate-50 sm:inline-flex">
            Planos
          </a>
          {home === "/" ? (
            <>
              <Link href="/entrar" className="inline-flex min-h-11 items-center rounded-lg px-3 text-slate-700 hover:bg-slate-50">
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

export async function SiteFooter() {
  const home = await siteHome();
  return (
    <footer className="border-t border-slate-100 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
        <p>
          RecebeFácil é um produto da{" "}
          <a href="https://inovesw.com.br/" target="_blank" rel="noopener noreferrer" className="font-semibold text-slate-900 underline underline-offset-2">
            InoveSw
          </a>
          .
          <span className="mt-1 block">
            <a href={CONTACT_MAILTO} className="underline underline-offset-2">{CONTACT_EMAIL}</a>
            {" · "}
            <a href={CONTACT_WHATSAPP} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">WhatsApp {CONTACT_PHONE}</a>
          </span>
        </p>
        <nav aria-label="Rodapé" className="flex flex-wrap gap-x-5 [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">
          {home === "/" ? <Link href="/entrar">Entrar</Link> : <a href="/">Painel</a>}
          <a href={`${home}#planos`}>Planos</a>
          <Link href="/termos">Termos</Link>
          <Link href="/privacidade">Privacidade</Link>
        </nav>
      </div>
    </footer>
  );
}
