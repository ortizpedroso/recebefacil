import { desc } from "drizzle-orm";
import { MarketplacePanel } from "@/components/marketplace-panel";
import { listShowcase, marketplacePanel } from "@/lib/marketplace-db";
import { requestOrigin } from "@/lib/pay-link";
import { isPlatformOwner } from "@/lib/platform-owner";
import { catalogItems, contentReports, organizations } from "@/lib/schema";
import { requireSession } from "@/lib/session";

export default async function VitrinePainelPage() {
  const session = await requireSession();
  const { db, org } = session;
  const [showcase, panel, items, orgs] = await Promise.all([
    listShowcase(db),
    marketplacePanel(db, org.id),
    db.select({ id: catalogItems.id, name: catalogItems.name }).from(catalogItems),
    db.select({ id: organizations.id, name: organizations.tradeName }).from(organizations),
  ]);
  const productName = new Map(items.map((i) => [i.id, i.name]));
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const owner = isPlatformOwner(session);
  const allReports = owner
    ? (await db.select().from(contentReports).orderBy(desc(contentReports.createdAt))).map((r) => ({
        id: r.id, protocol: r.protocol, product: `${productName.get(r.catalogItemId) ?? "Produto"} · ${orgName.get(r.merchantOrganizationId) ?? ""}`,
        status: r.status, sanction: r.sanction, decision: r.decision, createdAt: r.createdAt,
      }))
    : [];
  const commission = (rows: typeof panel.commissionsEarned) => rows.map((c) => ({
    id: c.id, product: productName.get(c.catalogItemId) ?? "Produto", grossCents: c.grossCents,
    netCents: c.netCents, commissionCents: c.commissionCents, merchantCents: c.merchantCents,
    status: c.status, availableOn: c.availableOn, paidOn: c.paidOn,
  }));
  return (
    <MarketplacePanel
      origin={await requestOrigin()}
      available={showcase.filter(({ org: merchant }) => merchant.id !== org.id).map(({ item, org: merchant }) => ({
        id: item.id, name: item.name, merchant: merchant.tradeName, priceCents: item.priceCents,
        commissionBp: item.affiliateCommissionBp, approval: item.affiliateApproval,
      }))}
      received={panel.received.map((l) => ({ id: l.id, productId: l.catalogItemId, product: productName.get(l.catalogItemId) ?? "Produto", other: orgName.get(l.affiliateOrganizationId) ?? "Afiliado", code: l.code, commissionBp: l.commissionBp, status: l.status, note: l.decisionNote }))}
      mine={panel.mine.map((l) => ({ id: l.id, productId: l.catalogItemId, product: productName.get(l.catalogItemId) ?? "Produto", other: orgName.get(l.merchantOrganizationId) ?? "Lojista", code: l.code, commissionBp: l.commissionBp, status: l.status, note: l.decisionNote }))}
      earned={commission(panel.commissionsEarned)}
      paid={commission(panel.commissionsPaid)}
      reports={panel.reports.map((r) => ({ id: r.id, protocol: r.protocol, product: productName.get(r.catalogItemId) ?? "Produto", status: r.status, sanction: r.sanction, decision: r.decision, createdAt: r.createdAt }))}
      events={panel.events.map((e) => ({ id: e.id, action: e.action, reason: e.reason, createdAt: e.createdAt }))}
      isOwner={owner}
      allReports={allReports}
      status={org.marketplaceStatus}
    />
  );
}
