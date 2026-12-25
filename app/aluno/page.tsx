import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { buttonClass, Field, inputClass, secondaryButtonClass } from "@/components/ui";
import { BUYER_COOKIE, buyerFromToken, buyerLibrary } from "@/lib/buyer";
import { getDb } from "@/lib/db";
import { formatDateBR } from "@/lib/dates";
import { buyerSignOutAction, requestRefundAction, setBuyerPasswordAction, toggleBuyerProgressAction } from "./actions";
import { money } from "@/components/ui";
import { listBuyerPurchases, listBuyerRefundRequests, REFUND_REASON_LABEL, REFUND_STATUS_LABEL } from "@/lib/refund-queue";
import type { RefundReason } from "@/lib/refund-mediation";

export const metadata: Metadata = { title: "Meus produtos", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AlunoPage({ searchParams }: { searchParams: Promise<{ senha?: string; cancelamento?: string }> }) {
  const db = await getDb();
  const buyer = await buyerFromToken(db, (await cookies()).get(BUYER_COOKIE)?.value);
  if (!buyer) redirect("/aluno/entrar");
  const [library, purchases, refundRequests] = await Promise.all([
    buyerLibrary(db, buyer),
    listBuyerPurchases(db, buyer.email),
    listBuyerRefundRequests(db, buyer.email),
  ]);
  const params = await searchParams;
  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl space-y-5 bg-[#F8FAFC] px-4 py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#0A5C44]">RecebeFácil</p>
          <h1 className="text-2xl font-bold text-slate-900">Meus produtos</h1>
          <p className="text-sm text-slate-600">{buyer.name ? `${buyer.name} · ` : ""}{buyer.email}</p>
        </div>
        <form action={buyerSignOutAction}><button type="submit" className={secondaryButtonClass}>Sair</button></form>
      </header>

      {params.senha === "ok" ? <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Senha criada. Da próxima vez você pode entrar com e-mail e senha.</p> : null}
      {params.senha === "erro" ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">A senha precisa ter pelo menos 8 caracteres.</p> : null}
      {params.cancelamento === "ok" ? <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Pedido de cancelamento registrado. O lojista tem prazo para responder e você acompanha aqui.</p> : null}
      {params.cancelamento === "erro" ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">Não foi possível registrar o pedido. Confira o valor (no máximo o restante pago) e tente de novo.</p> : null}

      {library.length === 0 ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Nenhum produto pago foi encontrado para este e-mail ainda.</section>
      ) : library.map((product) => (
        <section key={`${product.organizationId}:${product.itemId}`} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{product.company}</p>
            <h2 className="text-lg font-bold text-slate-900">{product.product}</h2>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100" aria-label={`Progresso ${product.progressPercent}%`}>
              <div className="h-full bg-[#00C853]" style={{ width: `${product.progressPercent}%` }} />
            </div>
            <p className="mt-1 text-xs text-slate-500">{product.progressPercent}% concluído</p>
          </div>
          {product.modules.map((mod) => (
            <div key={mod.id || mod.title} className="space-y-2">
              <h3 className="font-semibold text-slate-800">{mod.title}</h3>
              {mod.contents.map((content) => (
                <article key={content.id} className="space-y-2 rounded-lg border border-slate-100 bg-slate-50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-slate-900">{content.completed ? "✓ " : ""}{content.title}</p>
                    {content.lockedUntil ? <span className="text-xs font-semibold text-slate-500">Libera em {formatDateBR(content.lockedUntil)}</span> : null}
                  </div>
                  {content.text ? <p className="whitespace-pre-line text-sm text-slate-600">{content.text}</p> : null}
                  {!content.lockedUntil && content.kind === "video" && content.url ? (
                    <div className="aspect-video overflow-hidden rounded-lg bg-black">
                      <iframe src={content.url} title={content.title} className="h-full w-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
                    </div>
                  ) : !content.lockedUntil && content.url ? (
                    <a href={content.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-lg bg-[#00C853] px-4 py-2 text-sm font-bold text-white">Abrir conteúdo</a>
                  ) : null}
                  {!content.lockedUntil && !content.id.startsWith("entrega:") ? (
                    <form action={toggleBuyerProgressAction.bind(null, content.id, !content.completed)}>
                      <button type="submit" className="text-sm font-semibold text-[#0A5C44] underline">{content.completed ? "Marcar como não concluído" : "Marcar como concluído"}</button>
                    </form>
                  ) : null}
                </article>
              ))}
            </div>
          ))}
        </section>
      ))}


      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Cancelar ou pedir reembolso</h2>
          <p className="text-sm text-slate-600">
            Arrependimento em até 7 dias do recebimento: o lojista tem 24 horas para agir e, sem resposta, a plataforma reembolsa integral. Garantia, defeito ou política da loja: prazo de 72 horas úteis e, sem acordo, mediação com prova dos dois lados.
          </p>
        </div>
        {refundRequests.length > 0 ? (
          <div className="space-y-2">
            {refundRequests.map((row) => (
              <article key={row.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-sm text-slate-700">
                <strong>{REFUND_REASON_LABEL[row.reason as RefundReason] ?? row.reason}</strong> · {money(row.amountCents)} · {REFUND_STATUS_LABEL[row.status]}
                {row.merchantDeadlineAt && row.status === "aguardando_lojista" ? <> · lojista responde até {new Date(row.merchantDeadlineAt).toLocaleString("pt-BR")}</> : null}
                {row.status === "reembolsado" ? <> · reembolsado {money(row.refundedCents)}</> : null}
                {row.decisionNote ? <span className="block text-slate-600">{row.decisionNote}</span> : null}
              </article>
            ))}
          </div>
        ) : null}
        {purchases.length === 0 ? (
          <p className="text-sm text-slate-600">Nenhuma compra paga encontrada para pedir cancelamento.</p>
        ) : purchases.map((purchase) => (
          <form key={purchase.chargeId} action={requestRefundAction} className="space-y-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
            <input type="hidden" name="organizationId" value={purchase.organizationId} />
            <input type="hidden" name="chargeId" value={purchase.chargeId} />
            <p className="text-sm text-slate-700"><strong>{purchase.product}</strong> · {purchase.company} · pago {money(purchase.paidCents)}{purchase.paidOn ? ` em ${formatDateBR(purchase.paidOn)}` : ""}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Motivo">
                <select name="reason" className={inputClass} defaultValue="arrependimento">
                  <option value="arrependimento">Arrependimento (7 dias)</option>
                  <option value="garantia">Garantia</option>
                  <option value="defeito">Defeito</option>
                  <option value="politica-lojista">Política da loja</option>
                </select>
              </Field>
              <Field label="Valor (opcional)" hint="vazio = restante pago"><input name="amount" inputMode="decimal" className={inputClass} /></Field>
            </div>
            <Field label="O que aconteceu?"><input name="description" className={inputClass} /></Field>
            {purchase.productKind === "digital" ? (
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="digitalConsumed" /> Já consumi/acessei o conteúdo digital</label>
            ) : null}
            {purchase.productKind === "fisico" ? <p className="text-sm text-slate-600">Produto físico: a devolução é registrada na mediação e o frete reverso é do lojista no arrependimento legal.</p> : null}
            <button type="submit" className={buttonClass}>Pedir cancelamento</button>
          </form>
        ))}
      </section>

      <details className="rounded-xl border border-slate-200 bg-white p-5">
        <summary className="cursor-pointer font-semibold text-slate-800">Criar ou trocar minha senha</summary>
        <form action={setBuyerPasswordAction} className="mt-3 space-y-3">
          <Field label="Nova senha" hint="pelo menos 8 caracteres"><input name="senha" type="password" required minLength={8} autoComplete="new-password" className={inputClass} /></Field>
          <button type="submit" className={buttonClass}>Salvar senha</button>
        </form>
      </details>
    </main>
  );
}
