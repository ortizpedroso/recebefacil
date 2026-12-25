import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CopyButton } from "@/components/copy-button";
import { PayOnline } from "@/components/pay-online";
import { PixelEvents } from "@/components/pixel-events";
import { acceptPostPurchaseAction, payStatusAction, startPaymentAction } from "./actions";
import { redirect } from "next/navigation";
import { BuyerForm, InterestForm } from "@/components/product-forms";
import { PayFrame } from "@/components/pay-frame";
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
function ProductView({ token, page, margin, utm, affiliateCode }: { token: string; page: ProductPage; margin: { marginBp: number; marginFixedCents: number }; utm?: Record<string,string>; affiliateCode?: string }) {
  const { company, product } = page;
  return (
    <PayFrame company={company} logoSrc={logoSrc(token, company.hasLogo)} greeting="Olá!" demo={page.demo} showFees={page.mode === "buy"}>

      <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
        {product.photoIds.length ? <div className="space-y-2"><ProductPhoto name={product.name} src={photoPath(product.photoIds[0])} className="aspect-[4/3] w-full rounded-[10px] text-3xl" />{product.photoIds.length > 1 ? <div className="flex gap-2 overflow-x-auto pb-1">{product.photoIds.map((photoId) => <span key={photoId} className="h-16 w-20 shrink-0 overflow-hidden rounded-lg"><ProductPhoto name={product.name} src={photoPath(photoId)} className="h-16 w-20 text-sm" /></span>)}</div> : null}</div> : null}
        <h2 className="text-lg font-bold text-slate-900">{product.name}</h2>
        {product.description ? <p className="whitespace-pre-line text-sm text-slate-600">{product.description}</p> : null}
        {product.anchorPriceCents ? <p className="text-sm tabular-nums text-slate-400 line-through">{money(product.anchorPriceCents)}</p> : null}
        <p className="text-2xl font-bold tabular-nums text-slate-900">{money(product.priceCents)}</p>
        <p className="text-sm text-slate-500">Vendido por {company.legalName || company.name}{company.documentLabel ? ` · ${company.documentLabel}` : ""}{product.guaranteeDays > 0 ? ` · garantia de ${product.guaranteeDays} dias com o lojista` : " · garantia conforme a lei e a oferta do lojista"}{product.hasDigitalDelivery ? " · acesso liberado após confirmação do pagamento" : ""}</p>
      </section>

      {!page.available ? (
        <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 text-center text-sm font-semibold text-slate-600">Produto indisponível no momento.</section>
      ) : page.mode === "interest" ? (
        <InterestForm token={token} />
      ) : (
        <><PixelEvents tracking={page.tracking} event="InitiateCheckout" valueCents={product.priceCents} eventId={`checkout:${product.id}${page.offer ? `:${page.offer.id}` : ""}`} /><BuyerForm token={token} priceCents={product.priceCents} maxInstallments={product.maxInstallments} marginBp={margin.marginBp} marginFixedCents={margin.marginFixedCents} bump={page.bump} bumps={page.bumps} utm={utm} affiliateCode={affiliateCode} /></>
      )}

    </PayFrame>
  );
}

function PostPurchase({ token, offer, stage }: { token: string; offer: NonNullable<import("@/lib/pay-page").PayPage["upsell"]>; stage: "upsell" | "downsell" }) {
  async function accept() { "use server"; const r = await acceptPostPurchaseAction(token, stage); if (r.ok) redirect(`/pagar/${r.chargeToken}`); }
  return (
    <section className="space-y-3 rounded-xl border border-[#0A5C44]/30 bg-white p-5 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-[#0A5C44]">Oferta opcional, sem pegadinha</p>
      <h2 className="font-bold text-slate-900">{offer.name}</h2>
      {offer.description ? <p className="whitespace-pre-line text-sm text-slate-600">{offer.description}</p> : null}
      <p className="text-sm text-slate-700">Total desta oferta: <strong className="tabular-nums">{money(offer.priceCents)}</strong>{offer.guaranteeDays > 0 ? ` · garantia de ${offer.guaranteeDays} dias` : ""}. É uma nova cobrança, separada da que você já pagou.</p>
      <form action={accept}><button type="submit" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[#00C853] px-4 py-3 text-base font-bold text-white hover:bg-[#00a846]">Sim, quero por {money(offer.priceCents)}</button></form>
      <a href={stage === "upsell" ? `/pagar/${token}?oferta=downsell` : `/pagar/${token}?oferta=nao`} className="block text-center text-sm font-semibold text-slate-500 underline">Não, obrigado</a>
    </section>
  );
}

export default async function PagarPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams?: Promise<Record<string,string|string[]|undefined>> }) {
  const { token } = await params; const query = searchParams ? await searchParams : {}; const utm = Object.fromEntries(["utm_source","utm_medium","utm_campaign","utm_term","utm_content"].flatMap(k=>typeof query[k]==="string"?[[k,query[k] as string]]:[]));
  if (productIdOf(token) !== null) {
    const product = await loadProductPage(await getDb(), token);
    if (!product) notFound();
    const { marginBp, marginFixedCents } = await loadPlatformSettings(await getDb());
    return <ProductView token={token} page={product} margin={{ marginBp, marginFixedCents }} utm={utm} affiliateCode={typeof query.ref === "string" ? query.ref : undefined} />;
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
        <><PixelEvents tracking={page.tracking} event="Purchase" valueCents={page.totalCents} eventId={page.purchaseEventId} /><section className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center text-sm font-semibold text-emerald-800"><p>Este pagamento já foi recebido. Obrigado!</p><a href="/aluno/entrar" className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#00C853] px-4 py-2 font-bold text-white">Entrar em Meus produtos</a></section></>
      ) : null}
      {page.state === "paid" && page.delivery.length > 0 ? (
        <section className="space-y-3 rounded-xl border border-[#0A5C44]/30 bg-[#F4FBF7] p-5 shadow-sm">
          <h2 className="font-bold text-[#0A5C44]">Seu acesso</h2>
          {page.delivery.map((item) => (
            <div key={item.description} className="space-y-2">
              <p className="text-sm font-semibold text-slate-900">{item.description}</p>
              {item.thankYouText ? <p className="whitespace-pre-line text-sm text-slate-600">{item.thankYouText}</p> : null}
              {item.text ? <p className="whitespace-pre-line text-sm text-slate-600">{item.text}</p> : null}
              {item.thankYouUrl ? <a href={item.thankYouUrl} target="_blank" rel="noopener noreferrer" className="block text-sm font-semibold text-[#0A5C44] underline">Continuar</a> : null}
              {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[#00C853] px-4 py-3 text-base font-bold text-white hover:bg-[#00a846]">Acessar agora</a> : null}
            </div>
          ))}
        </section>
      ) : null}
      {page.state === "paid" && page.members.length > 0 ? (
        <section className="space-y-3 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Área de membros</h2>
          {page.members.map((group) => (
            <div key={group.product} className="space-y-2">
              <p className="text-sm font-semibold text-slate-900">{group.product}</p>
              {group.contents.map((content) => (
                <div key={content.title} className="rounded-lg bg-slate-50 px-3 py-2">
                  <p className="text-sm font-semibold text-slate-800">{content.title}</p>
                  {content.text ? <p className="whitespace-pre-line text-sm text-slate-600">{content.text}</p> : null}
                  {content.url ? <a href={content.url} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[#0A5C44] underline">Abrir conteúdo</a> : null}
                </div>
              ))}
            </div>
          ))}
        </section>
      ) : null}
      {page.state === "paid" && query.oferta !== "nao" && query.oferta !== "downsell" && page.upsell ? <PostPurchase token={token} offer={page.upsell} stage="upsell" /> : null}
      {page.state === "paid" && query.oferta === "downsell" && page.downsell ? <PostPurchase token={token} offer={page.downsell} stage="downsell" /> : null}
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
