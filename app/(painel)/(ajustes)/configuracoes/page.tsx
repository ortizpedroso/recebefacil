import { CompanyForm } from "@/components/settings-forms";
import { Card } from "@/components/ui";
import { roleLabel } from "@/lib/access";
import { logoVersion } from "@/lib/logo";
import { requireSession } from "@/lib/session";

export default async function ConfiguracoesPage() {
  const session = await requireSession();
  const { org } = session;
  const logo = await logoVersion(session.db, org.id);
  return (
    <div className="space-y-4">
      <Card>
        <CompanyForm
          company={{ tradeName: org.tradeName, legalName: org.legalName, document: org.document, email: org.email, phone: org.phone, address: org.address, timezone: org.timezone, lateFineBp: org.lateFineBp, lateInterestMonthlyBp: org.lateInterestMonthlyBp, receiptText: org.receiptText, logoVersion: logo }}
        />
      </Card>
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
