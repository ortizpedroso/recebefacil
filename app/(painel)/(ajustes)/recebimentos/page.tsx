import { ReceivingForm } from "@/components/settings-forms";
import { Card } from "@/components/ui";
import { canReceiveOnlineNow } from "@/lib/billing";
import { marginLabel } from "@/lib/fees";
import { loadPlatformSettings, platformSettingsView } from "@/lib/platform-settings";
import { requireSession } from "@/lib/session";
import { loadSubaccountDocuments, refreshSubaccountStatus, SUBACCOUNT_LABEL } from "@/lib/subaccount";

export const dynamic = "force-dynamic";

export default async function RecebimentosPage() {
  const { db, org } = await requireSession();
  const settings = await loadPlatformSettings(db);
  const platform = platformSettingsView(settings);
  const subaccountStatus = org.asaasAccountId ? await refreshSubaccountStatus(db, org, settings).catch(() => org.asaasAccountStatus) : "";
  // Documentos pendentes da aprovação: o link externo do Asaas é o próximo passo do titular.
  const documents = org.asaasAccountId ? await loadSubaccountDocuments({ ...org, asaasAccountStatus: subaccountStatus }, settings).catch(() => null) : null;
  const planAllowed = await canReceiveOnlineNow(db, org);
  return (
    <div className="space-y-4">
      <Card>
        <ReceivingForm
          pixKey={org.pixKey}
          instructions={org.paymentInstructions}
          initialMode={org.receivingMode}
          link={org.asaasWalletId ? { accountName: org.asaasAccountName, walletTail: org.asaasWalletId.slice(-6), ...(org.asaasAccountId ? { subaccountLabel: SUBACCOUNT_LABEL[subaccountStatus] } : {}) } : null}
          subaccountDefaults={{ document: org.document, name: org.legalName || org.tradeName, email: org.email, phone: org.phone }}
          offer={{ available: platform.ready, planAllowed, feeBp: platform.feeBp, environment: platform.environment, marginLabel: marginLabel(settings) }}
        />
      </Card>
      {documents && documents.pending > 0 ? (
        <Card>
          <div className="space-y-2">
            <p className="text-sm font-semibold text-slate-900">Documentos para aprovar sua conta</p>
            <p className="text-sm text-slate-700">
              {documents.pending === 1 ? "Falta 1 documento" : `Faltam ${documents.pending} documentos`} para o Asaas aprovar a conta de recebimento.
              {documents.onboardingUrl ? " Envie pelo link seguro do Asaas; pode ser pedido documento e selfie do titular." : " Assim que o Asaas liberar o link de envio, ele aparece aqui."}
            </p>
            {documents.onboardingUrl ? (
              <a href={documents.onboardingUrl} target="_blank" rel="noreferrer" className="inline-block rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white">
                Enviar documentos
              </a>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
