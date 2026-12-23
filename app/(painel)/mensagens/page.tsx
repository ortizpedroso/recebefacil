import { desc, eq } from "drizzle-orm";
import { buyAutomationPlanAction, buyWhatsAppCreditsAction, campaignAction, saveWhatsAppCreditsSettingsAction } from "@/app/actions";
import { listPlatformCharges } from "@/lib/platform-billing";
import { buttonClass, Card, Title } from "@/components/ui";
import { formatBRL, cents } from "@/lib/money";
import { campaignRecipients, clients, whatsappMessages } from "@/lib/schema";
import { requireSession } from "@/lib/session";
import { AUTOMATION_PLAN, creditBalances, expiringLots, listCreditOrders, loadWhatsAppSettings, WHATSAPP_CREDIT_PACKAGES } from "@/lib/whatsapp-credits";
import { FEE_REASONS } from "@/lib/transparency";

const inputClass = "w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm";
const kindLabel = { marketing: "Marketing / recuperação", utilidade: "Utilidade", atendimento: "Atendimento" } as const;

export default async function MensagensPage() {
  const session = await requireSession();
  const [people, queue, balances, settings, orders, expiring, messages, platformCharges] = await Promise.all([
    session.db.select().from(clients).where(eq(clients.organizationId, session.org.id)),
    session.db.select().from(campaignRecipients).where(eq(campaignRecipients.organizationId, session.org.id)).orderBy(desc(campaignRecipients.id)).limit(30),
    creditBalances(session.db, session.org.id),
    loadWhatsAppSettings(session.db, session.org.id),
    listCreditOrders(session.db, session.org.id),
    expiringLots(session.db, session.org.id),
    session.db.select().from(whatsappMessages).where(eq(whatsappMessages.organizationId, session.org.id)).orderBy(desc(whatsappMessages.createdAt)).limit(30),
    listPlatformCharges(session.db, session.org.id, 10),
  ]);
  return (
    <div className="space-y-4">
      <Title hint="Créditos pré-pagos separados por tipo. Sem saldo, não envia. O crédito só é consumido quando a mensagem é entregue.">Mensagens e WhatsApp</Title>
      <div className="grid gap-3 md:grid-cols-3">
        {(Object.keys(kindLabel) as (keyof typeof kindLabel)[]).map((kind) => (
          <Card key={kind}>
            <p className="text-sm text-[#64748B]">{kindLabel[kind]}</p>
            <p className="text-3xl font-semibold">{balances[kind].available}</p>
            <p className="text-sm text-[#64748B]">disponíveis · {balances[kind].reserved} reservados · {balances[kind].consumed} entregues</p>
            {balances[kind].expiringSoon > 0 ? <p className="text-sm text-amber-700">{balances[kind].expiringSoon} vencem em até 30 dias.</p> : null}
          </Card>
        ))}
      </div>
      {expiring.length > 0 ? <Card><p className="text-sm">Créditos vencendo: {expiring.map((lot) => `${lot.available} de ${kindLabel[lot.kind]} até ${new Date(lot.expiresAt).toLocaleDateString("pt-BR")}`).join("; ")}.</p></Card> : null}
      <Card>
        <p className="mb-1 font-medium">Comprar créditos</p>
        <p className="mb-3 text-sm text-[#64748B]">{FEE_REASONS.whatsappCredits} {FEE_REASONS.automation} O pedido nasce pendente, sem débito surpresa: créditos e pacote só entram após a confirmação do pagamento. Créditos avulsos valem por 12 meses. Pacote Automação: {formatBRL(cents(AUTOMATION_PLAN.amountCents))}/mês com {AUTOMATION_PLAN.marketing} de marketing + {AUTOMATION_PLAN.atendimento} de atendimento do mês, sem acumular.</p>
        <div className="grid gap-2 md:grid-cols-2">
          {WHATSAPP_CREDIT_PACKAGES.map((pack) => (
            <form key={pack.code} action={async (formData) => { "use server"; await buyWhatsAppCreditsAction(formData); }} className="flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] p-3">
              <input type="hidden" name="packageCode" value={pack.code} />
              <span className="text-sm">{pack.label}<br /><strong>{formatBRL(cents(pack.amountCents))}</strong></span>
              <button className={buttonClass}>Pedir</button>
            </form>
          ))}
        </div>
        <form action={async (formData) => { "use server"; await buyAutomationPlanAction(formData); }} className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] p-3">
          <span className="text-sm">Pacote Automação do mês<br /><strong>{formatBRL(cents(AUTOMATION_PLAN.amountCents))}/mês</strong> · {AUTOMATION_PLAN.marketing} marketing + {AUTOMATION_PLAN.atendimento} atendimento, sem acumular</span>
          <button className={buttonClass}>Assinar o mês</button>
        </form>
        {orders.length > 0 ? <div className="mt-3 space-y-1">{orders.slice(-10).reverse().map((order) => <p key={order.id} className="text-sm text-[#64748B]">{order.packageCode} · {order.quantity} créditos · {formatBRL(cents(order.amountCents))} · {order.status}</p>)}</div> : null}
        {platformCharges.length > 0 ? <div className="mt-3 space-y-1">{platformCharges.map((charge) => <p key={charge.id} className="text-sm text-[#64748B]">{charge.description} · {formatBRL(cents(charge.amountCents))}{charge.offsetCents > 0 ? ` (abatido ${formatBRL(cents(charge.offsetCents))})` : ""} · {charge.status}{charge.status !== "pago" && charge.invoiceUrl ? <> · <a className="underline" href={charge.invoiceUrl} target="_blank" rel="noreferrer">pagar fatura</a></> : null}</p>)}</div> : null}
      </Card>
      <Card>
        <p className="mb-1 font-medium">WhatsApp oficial</p>
        <p className="mb-3 text-sm text-[#64748B]">Desligado por padrão. Para enviar, ligue aqui, informe os templates aprovados pela Meta e configure número/token. Recuperação de carrinho é marketing, respeita opt-out, horário comercial e tetos.</p>
        <form action={async (formData) => { "use server"; await saveWhatsAppCreditsSettingsAction(formData); }} className="grid gap-3 md:grid-cols-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> Ligar envio oficial</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="recoveryEnabled" defaultChecked={settings.recoveryEnabled} /> Recuperação de carrinho por WhatsApp</label>
          <label className="text-sm">Número remetente<select name="senderMode" defaultValue={settings.senderMode} className={inputClass}><option value="plataforma">Número da plataforma</option><option value="lojista">Meu número conectado</option></select></label>
          <label className="text-sm">Teto diário<input name="dailyCap" type="number" min={1} max={5000} defaultValue={settings.dailyCap} className={inputClass} /></label>
          <label className="text-sm">Template marketing<input name="templateMarketing" defaultValue={settings.templateMarketing} placeholder="recuperacao_carrinho" className={inputClass} /></label>
          <label className="text-sm">Template utilidade<input name="templateUtility" defaultValue={settings.templateUtility} placeholder="aviso_pagamento" className={inputClass} /></label>
          <label className="text-sm">Template atendimento<input name="templateService" defaultValue={settings.templateService} placeholder="atendimento_cliente" className={inputClass} /></label>
          <label className="text-sm">Idioma do template<input name="templateLanguage" defaultValue={settings.templateLanguage} className={inputClass} /></label>
          <button className={buttonClass}>Salvar WhatsApp</button>
        </form>
      </Card>
      <Card>
        <p className="mb-2 font-medium">Últimas mensagens oficiais</p>
        {messages.length === 0 ? <p className="text-sm text-[#64748B]">Nenhuma mensagem oficial ainda.</p> : messages.map((item) => (
          <p key={item.id} className="border-t border-[#E2E8F0] py-2 text-sm">{item.toPhone} · {kindLabel[item.kind]} · {item.purpose} · {item.status}{item.error ? ` · ${item.error}` : ""}</p>
        ))}
      </Card>
      <Card>
        <p className="mb-2 font-medium">Fila manual antiga</p>
        <form action={async (formData) => { "use server"; await campaignAction(formData); }} className="space-y-3">
          <textarea name="body" required minLength={3} defaultValue="Olá, {nome}. Segue o lembrete da sua cobrança." className={inputClass} aria-label="Mensagem" />
          <div className="grid gap-2 md:grid-cols-2">
            {people.map((client) => (
              <label key={client.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="clientId" value={client.id} />
                <span>{client.name}</span><span className="text-[#64748B]">{client.whatsapp}</span>
              </label>
            ))}
          </div>
          <button className={buttonClass}>Gravar fila</button>
        </form>
        {queue.map((item) => <p key={item.id} className="border-t border-[#E2E8F0] py-2 text-sm">{item.phone} · {item.status} · {item.body}</p>)}
      </Card>
    </div>
  );
}
