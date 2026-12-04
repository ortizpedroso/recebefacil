import { notFound } from "next/navigation";
import { EmailSettingsForm } from "@/components/email-settings-form";
import { PlatformForm } from "@/components/platform-form";
import { CourtesyControl, PromotionAdmin } from "@/components/promotion-admin";
import { MetaSignupForm } from "@/components/whatsapp-connect";
import { emailView } from "@/lib/mailer";
import { Card, Table } from "@/components/ui";
import { WEBHOOK_EVENTS_TO_ENABLE } from "@/lib/asaas-webhook";
import { listSubscribers, PLAN_LABEL, STATE_LABEL } from "@/lib/billing";
import { formatDateBR, todayIn } from "@/lib/dates";
import { requestOrigin } from "@/lib/pay-link";
import { isPlatformOwner } from "@/lib/platform-owner";
import { loadPlatformSettings, platformSettingsView } from "@/lib/platform-settings";
import { pendingPromotions } from "@/lib/promotions";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function PlataformaPage() {
  const session = await requireSession();
  if (!isPlatformOwner(session)) notFound();
  const settings = await loadPlatformSettings(session.db);
  const view = platformSettingsView(settings);
  const origin = await requestOrigin();
  const today = todayIn("America/Sao_Paulo");
  const [subscribers, promotions] = await Promise.all([listSubscribers(session.db, today), pendingPromotions(session.db, today)]);
  return (
    <div className="space-y-4">
      <PlatformForm view={view} webhookUrl={`${origin}/api/webhooks/asaas`} whatsappWebhookUrl={`${origin}/api/webhooks/whatsapp`} events={WEBHOOK_EVENTS_TO_ENABLE} />
      <EmailSettingsForm view={emailView(settings)} ownerEmail={session.viewerEmail} />
      <Card className="space-y-2 text-sm text-slate-700">
        <h2 className="font-bold text-slate-900">Subcontas e saques dos lojistas</h2>
        <p>Os lojistas abrem a conta de recebimento pela chave desta plataforma. Peça ao Asaas para liberar a criação de subcontas na sua conta antes de usar em produção.</p>
        <p>Cada saque de subconta pede autorização a esta plataforma. No Asaas, abra Integrações, Mecanismos de segurança, Validação de saque via webhook, e use:</p>
        <p className="break-all rounded-lg bg-slate-50 px-3 py-2 font-mono text-[13px] text-slate-900">{`${origin}/api/webhooks/asaas/saque`}</p>
        <p>O token é o mesmo do webhook de cobranças. Só passa saque pedido pelo próprio lojista no RecebeFácil, com o mesmo valor.</p>
      </Card>
      <PromotionAdmin promotions={promotions} today={today} />
      <MetaSignupForm appId={settings.metaAppId} configId={settings.metaConfigId} hasSecret={Boolean(settings.whatsappAppSecretEnc)} />
      <Card className="space-y-3">
        <div>
          <h2 className="font-bold text-slate-900">Assinantes</h2>
          <p className="text-sm text-slate-500">Quem usa o RecebeFácil, em que plano está e quando vence. A cortesia libera tudo sem mensalidade e sem margem, para você ou para quem quiser.</p>
        </div>
        {subscribers.length === 0 ? (
          <p className="text-sm text-slate-500">Nenhuma empresa assinante ainda.</p>
        ) : (
          <Table>
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 font-semibold">Empresa</th>
                <th className="px-3 py-2 font-semibold">Plano</th>
                <th className="px-3 py-2 font-semibold">Situação</th>
                <th className="px-3 py-2 font-semibold">Próximo vencimento</th>
                <th className="px-3 py-2 font-semibold">Cortesia</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subscribers.map((row) => (
                <tr key={row.organizationId}>
                  <td className="px-3 py-2 font-medium text-slate-900">{row.company}</td>
                  <td className="px-3 py-2 text-slate-700">{PLAN_LABEL[row.planCode]}</td>
                  <td className="px-3 py-2 text-slate-700">{STATE_LABEL[row.state]}</td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{row.courtesy ? "Sem mensalidade" : formatDateBR(row.dueOn)}</td>
                  <td className="px-3 py-2">
                    <CourtesyControl organizationId={row.organizationId} company={row.company} active={row.courtesy} endsOn={row.courtesyEndsOn} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
