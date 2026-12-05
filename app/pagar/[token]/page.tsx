import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CopyButton } from "@/components/copy-button";
import { PayOnline } from "@/components/pay-online";
import { payStatusAction, startPaymentAction } from "./actions";
import { BuyerForm, InterestForm } from "@/components/product-forms";
import { Toaster } from "@/components/toast";
import { buttonClass, ProductPhoto, secondaryButtonClass } from "@/components/ui";
import { money } from "@/components/ui";
import { formatDateBR, whatsAppHref } from "@/lib/dates";
import { staticPixPayload } from "@/lib/pix-static";
import { getDb } from "@/lib/db";
import { requestOrigin } from "@/lib/pay-link";
import { loadPayPage, loadProductPage, loadShareInfo, photoPath, productIdOf, shortCodeOfToken, type ProductPage } from "@/lib/pay-page";
import { shareMetadata } from "@/lib/share-metadata";
import { loadPlatformSettings } from "@/lib/platform-settings";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  return shareMetadata(await loadShareInfo(await getDb(), token), await requestOrigin());
}

function logoSrc(token: string, hasLogo: boolean): string | null {
  const code = hasLogo ? shortCodeOfToken(token) : null;
  return code ? `/p/${code}/logo` : null;
}

// Link de produto: mostra o produto e o formulário. Cumprimenta de forma genérica, sem nome de cliente reaproveitado pelo documento.
// Moldura das duas páginas de pagamento: a empresa no topo, o contato no rodapé.
function PayFrame({ company, logoSrc, greeting, demo, children }: { company: { name: string; phone: string; email: string }; logoSrc: string | null; greeting: string; demo: boolean; children: React.ReactNode }) {
  const contact = [company.phone, company.email].filter(Boolean).join(" · ");
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-4 px-4 py-8">
      <header className="space-y-1 rounded-xl border border-[#E2E8F0] bg-white p-5 text-center shadow-sm">
        {logoSrc ? (
          <img src={logoSrc} alt={company.name} className="mx-auto h-14 max-w-[10rem] rounded-lg object-contain" />
        ) : (
          <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-teal-700 text-lg font-bold text-white">{company.name.charAt(0).toUpperCase()}</span>
        )}
        <h1 className="text-xl font-bold text-slate-900">{company.name}</h1>
        <p className="text-sm text-slate-500">{greeting}</p>
        {demo ? <p className="text-sm font-semibold text-red-700">Demonstração. Não faça nenhum pagamento.</p> : null}
      </header>
      {children}
      <footer className="pt-2 text-center text-sm text-slate-600">{contact || company.name}</footer>
      <Toaster />
    </main>
  );
}

function ProductView({ token, page, margin }: { token: string; page: ProductPage; margin: { marginBp: number; marginFixedCents: number } }) {
  const { company, product } = page;
  return (
    <PayFrame company={company} logoSrc={logoSrc(token, company.hasLogo)} greeting="Olá!" demo={page.demo}>

      <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
        {product.photoId ? <ProductPhoto name={product.name} src={photoPath(product.photoId)} className="aspect-[4/3] w-full rounded-[10px] text-3xl" /> : null}
        <h2 className="text-lg font-bold text-slate-900">{product.name}</h2>
        {product.description ? <p className="whitespace-pre-line text-sm text-slate-600">{product.description}</p> : null}
        <p className="text-2xl font-bold tabular-nums text-slate-900">{money(product.priceCents)}</p>
      </section>

      {!page.available ? (
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-center text-sm font-semibold text-slate-600">Produto indisponível no momento.</section>
      ) : page.mode === "interest" ? (
        <InterestForm token={token} />
      ) : (
        <BuyerForm token={token} priceCents={product.priceCents} maxInstallments={product.maxInstallments} marginBp={margin.marginBp} marginFixedCents={margin.marginFixedCents} />
      )}

    </PayFrame>
  );
}

export default async function PagarPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (productIdOf(token) !== null) {
    const product = await loadProductPage(await getDb(), token);
    if (!product) notFound();
    const { marginBp, marginFixedCents } = await loadPlatformSettings(await getDb());
    return <ProductView token={token} page={product} margin={{ marginBp, marginFixedCents }} />;
  }
  const page = await loadPayPage(await getDb(), token);
  if (!page) notFound();
  const { company } = page;
  const contact = [company.phone, company.email].filter(Boolean).join(" · ");
  const pixCode = page.state === "open" && !page.online && !page.demo && company.pixKey ? staticPixPayload({ key: company.pixKey, merchant: company.name, amountCents: page.totalCents }) : null;
  const hasPhone = company.phone.replace(/\D/g, "").length >= 10;
  const receiptHref = hasPhone ? whatsAppHref(company.phone, `Olá! Paguei ${page.title} de ${money(page.totalCents)} e envio o comprovante.`) : null;
  const askPixHref = hasPhone && !company.pixKey ? whatsAppHref(company.phone, `Olá! Quero pagar ${page.title} de ${money(page.totalCents)}. Qual é a chave Pix?`) : null;
  return (
    <PayFrame company={company} logoSrc={logoSrc(token, company.hasLogo)} greeting={`${page.clientFirstName ? `Olá, ${page.clientFirstName}. ` : ""}Este é o seu pagamento.`} demo={page.demo}>

      <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
        {page.items.map((item) => (
          <div key={`${item.description}-${item.unitCents}`} className="flex items-center gap-3">
            <span className="h-[52px] w-[52px] shrink-0 overflow-hidden rounded-[10px]">
              <ProductPhoto name={item.description} src={item.photoId ? photoPath(item.photoId) : undefined} className="h-[52px] w-[52px] text-base" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-slate-900">{item.description}</span>
              <span className="block text-[13px] tabular-nums text-slate-500">
                {item.quantity} × {money(item.unitCents)}
              </span>
            </span>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t border-slate-100 pt-3">
          <span className="text-sm text-slate-700">
            {page.title} · vence {formatDateBR(page.dueOn)}
          </span>
          {page.state === "open" ? <span className="whitespace-nowrap text-2xl font-bold tabular-nums text-slate-900">{money(page.totalCents)}</span> : null}
        </div>
        {page.state === "open" && page.feeCents > 0 ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            Este pagamento está atrasado. O total de {money(page.totalCents)} já inclui {money(page.feeCents)} de multa e juros sobre {money(page.openCents)}.
          </p>
        ) : null}
      </section>

      {page.state === "paid" ? (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center text-sm font-semibold text-emerald-800">Este pagamento já foi recebido. Obrigado!</section>
      ) : null}
      {page.state === "cancelled" ? (
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-center text-sm text-slate-600">Esta cobrança foi cancelada. Não é preciso pagar.</section>
      ) : null}

      {page.state === "open" && page.online ? <PayOnline
          valueCents={page.totalCents}
          needsDocument={page.online.needsDocument}
          methods={page.payMethods}
          start={startPaymentAction.bind(null, token)}
          isPaid={payStatusAction.bind(null, token)}
          paidText="Obrigado! Já avisamos quem vendeu para você."
        /> : null}
      {page.state === "open" && page.online && company.instructions ? <p className="whitespace-pre-line px-1 text-sm text-slate-600">{company.instructions}</p> : null}

      {page.state === "open" && !page.online ? (
        <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Como pagar</h2>
          {pixCode ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">Copie o código, abra o app do seu banco e escolha Pix copia e cola. O valor já vai preenchido.</p>
              <CopyButton text={pixCode} className={`${buttonClass} w-full py-3 text-base`} doneMessage="Código Pix copiado">
                Copiar código Pix de {money(page.totalCents)}
              </CopyButton>
            </div>
          ) : null}
          {company.pixKey ? (
            <div className="space-y-1.5">
              <p className="text-sm text-slate-600">{pixCode ? "Ou pague pela chave Pix e digite o valor:" : `Pague ${money(page.totalCents)} por Pix usando esta chave:`}</p>
              <div className="flex gap-2">
                <input readOnly value={company.pixKey} aria-label="Chave Pix" className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-base text-slate-800" />
                <CopyButton text={company.pixKey} className={secondaryButtonClass} doneMessage="Chave Pix copiada">
                  Copiar
                </CopyButton>
              </div>
            </div>
          ) : askPixHref ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">{company.name} vai te passar a chave Pix pelo WhatsApp. A mensagem já vai pronta.</p>
              <a href={askPixHref} target="_blank" rel="noopener noreferrer" className={`${buttonClass} w-full py-3 text-base`}>
                Pedir a chave Pix no WhatsApp
              </a>
            </div>
          ) : (
            <p className="text-sm text-slate-600">Peça a chave Pix para {company.name}{contact ? `: ${contact}` : ""}.</p>
          )}
          {company.instructions ? <p className="whitespace-pre-line text-sm text-slate-700">{company.instructions}</p> : null}
          {receiptHref ? (
            <a href={receiptHref} target="_blank" rel="noopener noreferrer" className={`${secondaryButtonClass} w-full py-3`}>
              Já paguei: enviar o comprovante no WhatsApp
            </a>
          ) : (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">Depois de pagar, envie o comprovante para {company.name}.</p>
          )}
        </section>
      ) : null}

    </PayFrame>
  );
}
