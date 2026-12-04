import { CompanyForm } from "@/components/settings-forms";
import { WhatsAppConnect } from "@/components/whatsapp-connect";
import { canReceiveOnlineNow } from "@/lib/billing";
import { signupConfig, whatsAppAccountView } from "@/lib/whatsapp-connect";
import { Card } from "@/components/ui";
import { roleLabel } from "@/lib/access";
import { logoVersion } from "@/lib/logo";
import { requireSession } from "@/lib/session";

export default async function ConfiguracoesPage() {
  const session = await requireSession();
  const { org } = session;
  const [logo, config, account, allowed] = await Promise.all([logoVersion(session.db, org.id), signupConfig(session.db), whatsAppAccountView(session.db, org.id), canReceiveOnlineNow(session.db, org)]);
  return (
    <div className="space-y-4">
      <Card>
        <CompanyForm
          company={{ tradeName: org.tradeName, legalName: org.legalName, document: org.document, email: org.email, phone: org.phone, address: org.address, timezone: org.timezone, lateFineBp: org.lateFineBp, lateInterestMonthlyBp: org.lateInterestMonthlyBp, receiptText: org.receiptText, logoVersion: logo }}
        />
      </Card>
      <WhatsAppConnect config={config} account={account} allowed={allowed} />
      <Card className="space-y-1 text-sm">
        <h2 className="font-bold text-slate-900">Sua conta</h2>
        <p className="text-slate-600">
          {session.profileName}
          {session.profileEmail ? ` · ${session.profileEmail}` : ""} · {roleLabel(session.role)}
        </p>
      </Card>
    </div>
  );
}
