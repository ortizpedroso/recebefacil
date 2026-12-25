import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { startTrial } from "./billing";
import { shiftDays, todayIn } from "./dates";
import { insertClient } from "./clients";
import type { DB } from "./db";
import { cents, type Cents } from "./money";
import { DomainError } from "./errors";
import { tracksStock, type CatalogKind } from "./labels";
import { DEFAULT_COMPANY_NAME, PUBLIC_DEMO_KEY } from "./onboarding";
import { createSale, registerPayment, type SaleInput } from "./ledger";
import { SHOWCASE_TERMS_VERSION, showcaseMissing } from "./marketplace";
import {
  catalogItems,
  charges,
  clients,
  members,
  organizations,
  sales,
  stockMoves,
} from "./schema";

export { insertClient, updateClient } from "./clients";

export type CatalogInput = {
  kind: CatalogKind;
  name: string;
  description: string;
  category: string;
  sku: string;
  priceCents: Cents;
  stockQuantity?: number | null;
  // Parcelamento máximo no link de produto: 1 (à vista) a 12. Omitido vale 1.
  maxInstallments?: number;
  bumpItemId?: string;
  digitalDeliveryUrl?: string;
  digitalDeliveryText?: string;
  format?: string;
  anchorPriceCents?: number | null;
  guaranteeDays?: number;
  thankYouText?: string;
  thankYouUrl?: string;
  upsellItemId?: string;
  downsellItemId?: string;
  showcaseEnabled?: boolean;
  affiliateCommissionBp?: number;
  affiliateApproval?: string;
  ownershipDeclared?: boolean;
  showcaseTermsAccepted?: boolean;
};

export const MAX_LINK_INSTALLMENTS = 12;

function maxInstallmentsOf(input: CatalogInput): number {
  const value = input.maxInstallments ?? 1;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LINK_INSTALLMENTS) {
    throw new DomainError(`O parcelamento vai de À vista até ${MAX_LINK_INSTALLMENTS} parcelas.`);
  }
  return value;
}

function checkoutFields(input: CatalogInput) {
  const bumpItemId = (input.bumpItemId ?? "").trim();
  const digitalDeliveryUrl = (input.digitalDeliveryUrl ?? "").trim();
  const digitalDeliveryText = (input.digitalDeliveryText ?? "").trim();
  if (digitalDeliveryUrl) {
    let url: URL;
    try { url = new URL(digitalDeliveryUrl); } catch { throw new DomainError("Informe um link de entrega válido, começando com https://"); }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new DomainError("O link de entrega precisa começar com https://");
  }
  if (digitalDeliveryText.length > 1000) throw new DomainError("As instruções de entrega são longas demais.");
  const format = (input.format ?? "").trim();
  if (format && !["fisico", "digital", "servico", "assinatura"].includes(format)) throw new DomainError("Escolha o tipo do produto: físico, digital, serviço ou assinatura.");
  const anchorPriceCents = input.anchorPriceCents ?? null;
  if (anchorPriceCents !== null && (!Number.isInteger(anchorPriceCents) || anchorPriceCents <= input.priceCents)) throw new DomainError("O preço de referência precisa ser maior que o preço de venda.");
  const guaranteeDays = input.guaranteeDays ?? 7;
  if (!Number.isInteger(guaranteeDays) || guaranteeDays < 0 || guaranteeDays > 365) throw new DomainError("A garantia vai de 0 a 365 dias.");
  const thankYouText = (input.thankYouText ?? "").trim();
  const thankYouUrl = (input.thankYouUrl ?? "").trim();
  if (thankYouText.length > 1000) throw new DomainError("A mensagem de obrigado é longa demais.");
  if (thankYouUrl) {
    let url: URL;
    try { url = new URL(thankYouUrl); } catch { throw new DomainError("Informe um link de obrigado válido, começando com https://"); }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new DomainError("O link de obrigado precisa começar com https://");
  }
  return { bumpItemId, digitalDeliveryUrl, digitalDeliveryText, format, anchorPriceCents, guaranteeDays, thankYouText, thankYouUrl, upsellItemId: (input.upsellItemId ?? "").trim(), downsellItemId: (input.downsellItemId ?? "").trim() };
}

function showcaseFields(input: CatalogInput, org: typeof organizations.$inferSelect, row?: typeof catalogItems.$inferSelect) {
  const enabled = input.showcaseEnabled ?? row?.showcaseEnabled ?? false;
  const commissionBp = input.affiliateCommissionBp ?? row?.affiliateCommissionBp ?? 0;
  const approval = input.affiliateApproval ?? row?.affiliateApproval ?? "manual";
  if (!["manual", "automatica"].includes(approval)) throw new DomainError("Aprovação de afiliado: manual ou automática.");
  const ownershipDeclared = input.ownershipDeclared ?? row?.ownershipDeclared ?? false;
  const acceptedAt = input.showcaseTermsAccepted ? new Date().toISOString() : row?.showcaseTermsAcceptedAt ?? "";
  const fields = {
    showcaseEnabled: enabled, affiliateCommissionBp: commissionBp, affiliateApproval: approval,
    ownershipDeclared, showcaseTermsVersion: acceptedAt ? SHOWCASE_TERMS_VERSION : row?.showcaseTermsVersion ?? "",
    showcaseTermsAcceptedAt: acceptedAt, showcaseStatus: enabled ? (row?.showcaseStatus === "removido_cautelar" || row?.showcaseStatus === "suspenso" ? row.showcaseStatus : "ativo") : row?.showcaseStatus ?? "",
  };
  if (enabled) {
    const missing = showcaseMissing({
      enabled, active: true, kind: input.kind, name: input.name, description: input.description,
      category: input.category, priceCents: input.priceCents, commissionBp, ownershipDeclared,
      termsAccepted: Boolean(acceptedAt), merchantStatus: org.marketplaceStatus,
      showcaseStatus: fields.showcaseStatus, merchantDocument: org.document, merchantEmail: org.email,
    });
    if (missing.length) throw new DomainError(`Para entrar na vitrine falta: ${missing.join("; ")}.`);
  }
  return fields;
}

async function assertBump(db: DB, organizationId: string, bumpItemId: string, selfId?: string) {
  if (!bumpItemId) return;
  if (bumpItemId === selfId) throw new DomainError("O item extra não pode ser o próprio produto.");
  const [bump] = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, bumpItemId)));
  if (!bump || !bump.active || bump.kind === "mensalidade") throw new DomainError("Escolha um item extra ativo da sua lista.");
}

// billing é só o espelho do tipo, para quem lê o banco direto.
const billingOf = (kind: CatalogKind) => (kind === "mensalidade" ? "recorrente" : "pontual");

export async function insertCatalog(db: DB, organizationId: string, input: CatalogInput) {
  const id = randomUUID();
  const maxInstallments = maxInstallmentsOf(input);
  const stockQuantity = tracksStock(input.kind) ? input.stockQuantity ?? null : null;
  const checkout = checkoutFields(input);
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
  if (!org) throw new DomainError("Empresa não encontrada.");
  const showcase = showcaseFields(input, org);
  await assertBump(db, organizationId, checkout.bumpItemId, id); await assertBump(db, organizationId, checkout.upsellItemId, id); await assertBump(db, organizationId, checkout.downsellItemId, id);
  const { showcaseTermsAccepted: _accepted, ...rest } = input;
  await db.insert(catalogItems).values({ id, organizationId, ...rest, ...checkout, ...showcase, maxInstallments, billing: billingOf(input.kind), stockQuantity, active: true });
  return id;
}

export async function updateCatalog(db: DB, organizationId: string, itemId: string, input: CatalogInput) {
  const [row] = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, itemId)));
  if (!row) throw new DomainError("Item não encontrado.");
  // Edição que não informa o parcelamento mantém o que o produto já tinha.
  const maxInstallments = input.maxInstallments === undefined ? row.maxInstallments : maxInstallmentsOf(input);
  const stockQuantity = tracksStock(input.kind) ? input.stockQuantity ?? null : null;
  const checkout = input.bumpItemId === undefined && input.digitalDeliveryUrl === undefined && input.digitalDeliveryText === undefined && input.format === undefined && input.anchorPriceCents === undefined && input.guaranteeDays === undefined && input.thankYouText === undefined && input.thankYouUrl === undefined && input.upsellItemId === undefined && input.downsellItemId === undefined
    ? { bumpItemId: row.bumpItemId, digitalDeliveryUrl: row.digitalDeliveryUrl, digitalDeliveryText: row.digitalDeliveryText, format: row.format, anchorPriceCents: row.anchorPriceCents, guaranteeDays: row.guaranteeDays, thankYouText: row.thankYouText, thankYouUrl: row.thankYouUrl, upsellItemId: row.upsellItemId, downsellItemId: row.downsellItemId }
    : checkoutFields({ ...input, format: input.format ?? row.format, anchorPriceCents: input.anchorPriceCents === undefined ? row.anchorPriceCents : input.anchorPriceCents, guaranteeDays: input.guaranteeDays ?? row.guaranteeDays, thankYouText: input.thankYouText ?? row.thankYouText, thankYouUrl: input.thankYouUrl ?? row.thankYouUrl });
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
  if (!org) throw new DomainError("Empresa não encontrada.");
  const showcase = showcaseFields(input, org, row);
  await assertBump(db, organizationId, checkout.bumpItemId, itemId); await assertBump(db, organizationId, checkout.upsellItemId, itemId); await assertBump(db, organizationId, checkout.downsellItemId, itemId);
  const { showcaseTermsAccepted: _accepted, ...rest } = input;
  await db.update(catalogItems).set({ ...rest, ...checkout, ...showcase, maxInstallments, billing: billingOf(input.kind), stockQuantity }).where(eq(catalogItems.id, itemId));
  if (stockQuantity !== null && stockQuantity !== row.stockQuantity) {
    await db.insert(stockMoves).values({ id: randomUUID(), organizationId, catalogItemId: itemId, saleId: null, quantity: stockQuantity - (row.stockQuantity ?? 0), reason: "ajuste", createdAt: new Date().toISOString() });
  }
}

async function sale(db: DB, organizationId: string, input: SaleInput) {
  return createSale(db, organizationId, input);
}

// Demo positiva e sempre atual: datas relativas a hoje, maioria recebida ou a vencer,
// um único atraso pequeno e recente. Nada de atraso de centenas de dias vendendo o problema.
export async function seedOrganization(db: DB, organizationId: string, today = todayIn("America/Manaus")) {
  const day = (offset: number) => shiftDays(today, offset);
  const person = (name: string, document: string, city: string, state: string) =>
    insertClient(db, organizationId, {
      kind: "pf",
      name,
      document,
      email: `${name.split(" ")[0].toLowerCase()}@exemplo.com`,
      phone: "(92) 98888-0000",
      whatsapp: "(92) 98888-0000",
      zip: "69000-000",
      state,
      city,
      district: "Centro",
      street: "Rua das Flores",
      number: "100",
      complement: "",
      notes: "Cadastro fictício para demonstração.",
    });

  const joao = await person("João Silva", "111.444.777-35", "Manaus", "AM");
  const maria = await person("Maria Oliveira", "390.533.447-05", "Belém", "PA");
  await person("Carlos Santos", "529.982.247-25", "São Paulo", "SP");
  await person("Ana Pereira", "153.509.460-56", "Recife", "PE");
  await person("Roberto Almeida", "286.255.878-87", "Curitiba", "PR");
  await person("Fernanda Costa", "455.187.238-57", "Salvador", "BA");
  const marcos = await person("Marcos Rodrigues", "746.395.180-48", "Goiânia", "GO");
  await person("Juliana Ferreira", "847.316.280-32", "Florianópolis", "SC");

  const terreno = await insertCatalog(db, organizationId, {
    kind: "produto",
    name: "Terreno residencial",
    description: "Lote residencial fictício.",
    category: "Imóveis",
    sku: "IMV-01",
    priceCents: cents(4_500_000),
    stockQuantity: 5,
  });
  const ar = await insertCatalog(db, organizationId, {
    kind: "servico",
    name: "Instalação de ar-condicionado",
    description: "Instalação de um split.",
    category: "Serviços",
    sku: "",
    priceCents: cents(240_000),
  });
  await insertCatalog(db, organizationId, {
    kind: "produto",
    name: "Móveis planejados",
    description: "Cozinha sob medida.",
    category: "Móveis",
    sku: "MOV-01",
    priceCents: cents(1_200_000),
    stockQuantity: 3,
  });
  await insertCatalog(db, organizationId, {
    kind: "servico",
    name: "Consultoria empresarial",
    description: "Encontro de diagnóstico.",
    category: "Consultoria",
    sku: "",
    priceCents: cents(150_000),
  });
  const curso = await insertCatalog(db, organizationId, {
    kind: "mensalidade",
    name: "Curso profissionalizante",
    description: "Mensalidade do curso.",
    category: "Educação",
    sku: "",
    priceCents: cents(200_000),
  });

  const base = {
    discountCents: cents(0),
    notes: "Venda fictícia.",
    periodicity: "mensal" as const,
    method: "Pix",
    makeContract: true,
  };

  const terrenoSale = await sale(db, organizationId, {
    ...base,
    clientId: marcos,
    soldOn: day(-40),
    mode: "parcelado",
    entryCents: cents(900_000),
    installmentCount: 12,
    firstDue: day(20),
    items: [{ catalogItemId: terreno, description: "Terreno residencial", kind: "produto", quantity: 1, unitCents: cents(4_500_000) }],
  });
  const arSale = await sale(db, organizationId, {
    ...base,
    clientId: joao,
    soldOn: day(-12),
    mode: "parcelado",
    entryCents: cents(80_000),
    installmentCount: 4,
    firstDue: day(18),
    method: "Boleto",
    items: [{ catalogItemId: ar, description: "Instalação de ar-condicionado", kind: "servico", quantity: 1, unitCents: cents(240_000) }],
  });
  await sale(db, organizationId, {
    ...base,
    clientId: maria,
    soldOn: day(0),
    mode: "avista",
    entryCents: cents(0),
    installmentCount: 1,
    firstDue: day(0),
    makeContract: false,
    paidNow: { method: "Pix", paidOn: day(0) },
    items: [{ catalogItemId: null, description: "Consultoria empresarial", kind: "servico", quantity: 1, unitCents: cents(150_000) }],
  });
  const moveisSale = await sale(db, organizationId, {
    ...base,
    clientId: joao,
    soldOn: day(-25),
    mode: "parcelado",
    entryCents: cents(200_000),
    installmentCount: 4,
    firstDue: day(5),
    items: [{ catalogItemId: null, description: "Projeto de móveis", kind: "produto", quantity: 1, unitCents: cents(1_000_000) }],
  });
  await sale(db, organizationId, {
    ...base,
    clientId: maria,
    soldOn: day(-15),
    mode: "recorrente",
    entryCents: cents(0),
    installmentCount: 1,
    firstDue: day(15),
    items: [{ catalogItemId: curso, description: "Curso profissionalizante", kind: "servico", quantity: 1, unitCents: cents(200_000) }],
  });

  await sale(db, organizationId, {
    ...base,
    clientId: maria,
    soldOn: day(-20),
    mode: "avista",
    entryCents: cents(0),
    installmentCount: 1,
    firstDue: day(-6),
    makeContract: false,
    items: [{ catalogItemId: null, description: "Bolo de aniversário", kind: "produto", quantity: 1, unitCents: cents(18_000) }],
  });

  const moveisCharges = await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, moveisSale)));
  const moveisEntry = moveisCharges.find((charge) => charge.amountCents === 200_000);
  if (moveisEntry) {
    await registerPayment(db, organizationId, {
      chargeId: moveisEntry.id,
      amountCents: cents(200_000),
      paidOn: day(-25),
      method: "Pix",
      note: "Entrada fictícia.",
      idempotencyKey: `seed-moveis-${organizationId}`,
    });
  }

  const entryCharges = await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, terrenoSale)));
  const entry = entryCharges.find((charge) => charge.amountCents === 900_000);
  if (entry) {
    await registerPayment(db, organizationId, {
      chargeId: entry.id,
      amountCents: cents(900_000),
      paidOn: day(-40),
      method: "Pix",
      note: "Entrada fictícia.",
      idempotencyKey: `seed-terreno-${organizationId}`,
    });
  }
  const arCharges = await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, arSale)));
  const arEntry = arCharges.find((charge) => charge.amountCents === 80_000);
  if (arEntry) {
    await registerPayment(db, organizationId, {
      chargeId: arEntry.id,
      amountCents: cents(80_000),
      paidOn: day(-12),
      method: "Pix",
      note: "Entrada fictícia.",
      idempotencyKey: `seed-ar-${organizationId}`,
    });
  }

  await db.insert(members).values([
    { id: randomUUID(), organizationId, name: "Camila Mendes", email: "camila@exemplo.com", role: "administrador", active: true },
    { id: randomUUID(), organizationId, name: "Rafael Nogueira", email: "rafael@exemplo.com", role: "financeiro", active: true },
    { id: randomUUID(), organizationId, name: "Beatriz Lima", email: "beatriz@exemplo.com", role: "vendedor", active: true },
  ]);
}

const DEMO_COMPANY = {
  tradeName: "Horizonte Comércio & Serviços",
  legalName: "Horizonte Comércio Demonstração Ltda",
  document: "34.567.890/0001-30",
  email: "contato@exemplo.com",
  phone: "(92) 3000-0000",
  address: "Av. Eduardo Ribeiro, 100, Centro, Manaus - AM",
  timezone: "America/Manaus",
  pixKey: "contato@exemplo.com",
  paymentInstructions: "Depois de pagar, envie o comprovante pelo WhatsApp (92) 3000-0000.",
};

const NEW_COMPANY = { tradeName: DEFAULT_COMPANY_NAME, legalName: "", document: "", email: "", phone: "", address: "", timezone: "America/Sao_Paulo" };

export async function ensureOrganization(db: DB, viewerKey: string, userName: string, userEmail = "voce@exemplo.com") {
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as DB;
    await scoped.execute(sql`select pg_advisory_xact_lock(hashtext(${viewerKey}))`);
    const [existing] = await scoped.select().from(organizations).where(eq(organizations.viewerKey, viewerKey));
    if (existing) {
      if (existing.document === "34.567.890/0001-12") {
        const document = "34.567.890/0001-30";
        await scoped.update(organizations).set({ document }).where(eq(organizations.id, existing.id));
        existing.document = document;
      }
      if (existing.tradeName === "Horizonte Comércio") {
        const tradeName = "Horizonte Comércio & Serviços";
        await scoped.update(organizations).set({ tradeName }).where(eq(organizations.id, existing.id));
        return { ...existing, tradeName };
      }
      return existing;
    }
    const id = randomUUID();
    const demo = viewerKey === PUBLIC_DEMO_KEY;
    await scoped.insert(organizations).values({
      id,
      viewerKey,
      ...(demo ? DEMO_COMPANY : NEW_COMPANY),
      createdAt: new Date().toISOString(),
    });
    // Só a demonstração pública nasce com dados de exemplo e sem plano. Empresa nova começa vazia, com 14 dias de teste.
    if (demo) await seedOrganization(scoped, id);
    else await startTrial(scoped, id, todayIn(NEW_COMPANY.timezone));
    await scoped.insert(members).values({
      id: randomUUID(),
      organizationId: id,
      name: userName,
      email: userEmail,
      role: "administrador",
      active: true,
    });
    const [created] = await scoped.select().from(organizations).where(eq(organizations.id, id));
    if (!created) throw new Error("Organização indisponível.");
    return created;
  });
}


export type Viewer = { id: string; email: string; name: string; emailVerified: boolean };
type Org = typeof organizations.$inferSelect;

export function viewerKeyOf(userId: string): string {
  return `user:${userId}`;
}

async function isEmptyOrganization(db: DB, organizationId: string): Promise<boolean> {
  const [hasClient] = await db.select({ id: clients.id }).from(clients).where(eq(clients.organizationId, organizationId)).limit(1);
  const [hasSale] = await db.select({ id: sales.id }).from(sales).where(eq(sales.organizationId, organizationId)).limit(1);
  const [hasItem] = await db.select({ id: catalogItems.id }).from(catalogItems).where(eq(catalogItems.organizationId, organizationId)).limit(1);
  return !hasClient && !hasSale && !hasItem;
}

// A empresa de quem entrou. Um convite só vale com o e-mail confirmado (senão qualquer um que cadastrasse o e-mail de um
// funcionário entraria na empresa) e só passa à frente da empresa própria enquanto ela está vazia.
export async function organizationFor(db: DB, viewer: Viewer): Promise<{ org: Org; owner: boolean }> {
  const viewerKey = viewerKeyOf(viewer.id);
  const [own] = await db.select().from(organizations).where(eq(organizations.viewerKey, viewerKey));
  if (viewer.emailVerified) {
    const [invited] = await db
      .select({ org: organizations })
      .from(members)
      .innerJoin(organizations, eq(organizations.id, members.organizationId))
      .where(
        and(
          eq(members.active, true),
          sql`lower(${members.email}) = ${viewer.email.toLowerCase()}`,
          sql`${organizations.viewerKey} <> ${viewerKey}`,
          sql`${organizations.viewerKey} <> ${PUBLIC_DEMO_KEY}`,
        ),
      )
      .orderBy(organizations.createdAt)
      .limit(1);
    if (invited && (!own || (await isEmptyOrganization(db, own.id)))) return { org: invited.org, owner: false };
  }
  if (own) return { org: own, owner: true };
  const created = await ensureOrganization(db, viewerKey, viewer.name, viewer.email);
  if (!created) throw new Error("Organização indisponível.");
  return { org: created, owner: true };
}
