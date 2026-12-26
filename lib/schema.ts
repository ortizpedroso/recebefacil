import { sql } from "drizzle-orm";
import { boolean, index, integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import type { DeclineReason, FollowupChannel, FollowupStage, LineKind, PaymentKind, QuoteStatus } from "./quote";

export type SubaccountStatus = "" | "pendente" | "em_analise" | "aprovada" | "reprovada" | "encerrada";
export type WithdrawalStatus = "pendente" | "processando" | "pago" | "falhou" | "cancelado";
export type SaleSource = "manual" | "link";

export const organizations = pgTable(
  "organizations",
  {
    id: text("id").primaryKey(),
    viewerKey: text("viewer_key").notNull(),
    tradeName: text("trade_name").notNull(),
    legalName: text("legal_name").notNull(),
    document: text("document").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    address: text("address").notNull(),
    timezone: text("timezone").notNull(),
    lateFineBp: integer("late_fine_bp").notNull().default(200),
    lateInterestMonthlyBp: integer("late_interest_monthly_bp").notNull().default(100),
    pixKey: text("pix_key").notNull().default(""),
    paymentInstructions: text("payment_instructions").notNull().default(""),
    // Texto padrão dos recibos avulsos (agradecimento, quitação). Cada recibo guarda a sua própria cópia.
    receiptText: text("receipt_text").notNull().default(""),
    receivingMode: text("receiving_mode").$type<"gestao" | "integrado">().notNull().default("gestao"),
    asaasWalletId: text("asaas_wallet_id").notNull().default(""),
    asaasAccountName: text("asaas_account_name").notNull().default(""),
    asaasCustomerId: text("asaas_customer_id"),
    // Subconta aberta pela plataforma. A chave dela fica cifrada: é com ela que o saldo e o saque são lidos.
    asaasAccountId: text("asaas_account_id").notNull().default(""),
    asaasAccountKeyEnc: text("asaas_account_key_enc").notNull().default(""),
    asaasAccountStatus: text("asaas_account_status").$type<SubaccountStatus>().notNull().default(""),
    // Fatia 2: rastreamento e webhook de saída do lojista. IDs de pixel são públicos; segredo do webhook fica cifrado.
    metaPixelId: text("meta_pixel_id").notNull().default(""),
    googleTagId: text("google_tag_id").notNull().default(""),
    tiktokPixelId: text("tiktok_pixel_id").notNull().default(""),
    metaConversionsTokenEnc: text("meta_conversions_token_enc").notNull().default(""),
    saleWebhookUrl: text("sale_webhook_url").notNull().default(""),
    saleWebhookSecretEnc: text("sale_webhook_secret_enc").notNull().default(""),
    // Vitrine/anti-pirataria: ativo | suspenso | banido, sempre com motivo e data auditáveis.
    marketplaceStatus: text("marketplace_status").notNull().default("ativo"),
    marketplaceStatusReason: text("marketplace_status_reason").notNull().default(""),
    marketplaceStatusAt: text("marketplace_status_at").notNull().default(""),
    riskScore: integer("risk_score").notNull().default(0),
    riskLevel: integer("risk_level").notNull().default(0),
    riskReason: text("risk_reason").notNull().default(""),
    riskLockedAt: text("risk_locked_at").notNull().default(""),
    riskNextReviewOn: text("risk_next_review_on").notNull().default(""),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("organizations_viewer_key").on(table.viewerKey)],
);

export const members = pgTable(
  "members",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    role: text("role").notNull(),
    // Lista JSON de permissões extras, além do papel. Veja parsePermissions em access.ts.
    permissions: text("permissions").notNull().default("[]"),
    active: boolean("active").notNull(),
  },
  (table) => [index("members_org").on(table.organizationId)],
);

export const clients = pgTable(
  "clients",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    document: text("document").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    whatsapp: text("whatsapp").notNull(),
    zip: text("zip").notNull(),
    state: text("state").notNull(),
    city: text("city").notNull(),
    district: text("district").notNull(),
    street: text("street").notNull(),
    number: text("number").notNull(),
    complement: text("complement").notNull(),
    notes: text("notes").notNull(),
    active: boolean("active").notNull(),
    asaasCustomerId: text("asaas_customer_id"),
    // Quem pediu para não receber lembretes. A régua da fase 2 lê esta coluna.
    optOutReminders: boolean("opt_out_reminders").notNull().default(false),
    optOutWhatsapp: boolean("opt_out_whatsapp").notNull().default(false),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("clients_org_name").on(table.organizationId, table.name)],
);

export const catalogItems = pgTable(
  "catalog_items",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    category: text("category").notNull(),
    sku: text("sku").notNull(),
    priceCents: integer("price_cents").notNull(),
    billing: text("billing").notNull().default("pontual"),
    stockQuantity: integer("stock_quantity"),
    // Parcelamento máximo no link de produto: 1 = à vista, 2 a 12 = "Até N parcelas".
    maxInstallments: integer("max_installments").notNull().default(1),
    // Checkout v1: 1 order bump opcional por link e entrega digital simples liberada após o pagamento.
    bumpItemId: text("bump_item_id").notNull().default(""),
    digitalDeliveryUrl: text("digital_delivery_url").notNull().default(""),
    digitalDeliveryText: text("digital_delivery_text").notNull().default(""),
    // Fatia 1 cadastro grandes players: formato, preço âncora, garantia e obrigado personalizado.
    format: text("format").notNull().default(""),
    anchorPriceCents: integer("anchor_price_cents"),
    guaranteeDays: integer("guarantee_days").notNull().default(7),
    thankYouText: text("thank_you_text").notNull().default(""),
    thankYouUrl: text("thank_you_url").notNull().default(""),
    upsellItemId: text("upsell_item_id").notNull().default(""),
    downsellItemId: text("downsell_item_id").notNull().default(""),
    // Vitrine opt-in por produto, desligada por padrão: serviço local/item usado fica só no link direto.
    showcaseEnabled: boolean("showcase_enabled").notNull().default(false),
    affiliateCommissionBp: integer("affiliate_commission_bp").notNull().default(0),
    affiliateApproval: text("affiliate_approval").notNull().default("manual"),
    ownershipDeclared: boolean("ownership_declared").notNull().default(false),
    showcaseTermsVersion: text("showcase_terms_version").notNull().default(""),
    showcaseTermsAcceptedAt: text("showcase_terms_accepted_at").notNull().default(""),
    showcaseStatus: text("showcase_status").notNull().default(""),
    active: boolean("active").notNull(),
  },
  (table) => [index("catalog_org").on(table.organizationId)],
);

export const catalogImages = pgTable(
  "catalog_images",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    catalogItemId: text("catalog_item_id").notNull(),
    mime: text("mime").notNull(),
    bytes: text("bytes").notNull().default(""),
    storageKey: text("storage_key").notNull().default(""),
    sizeBytes: integer("size_bytes").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("catalog_images_item").on(table.organizationId, table.catalogItemId, table.sortOrder)],
);

// Logo da empresa, uma por empresa. Fica fora de organizations para a imagem não ser lida a cada requisição.
export const organizationLogos = pgTable("organization_logos", {
  organizationId: text("organization_id").primaryKey(),
  mime: text("mime").notNull(),
  bytes: text("bytes").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sales = pgTable(
  "sales",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    code: text("code").notNull(),
    clientId: text("client_id").notNull(),
    soldOn: text("sold_on").notNull(),
    discountCents: integer("discount_cents").notNull(),
    totalCents: integer("total_cents").notNull(),
    notes: text("notes").notNull(),
    mode: text("mode").notNull(),
    status: text("status").notNull(),
    installmentCount: integer("installment_count"),
    periodicity: text("periodicity"),
    interestMonthlyBp: integer("interest_monthly_bp").notNull().default(0),
    adjustYearlyBp: integer("adjust_yearly_bp").notNull().default(0),
    entryCents: integer("entry_cents").notNull().default(0),
    // De onde a venda veio: lançada no painel (manual) ou pelo link de produto (link).
    source: text("source").$type<SaleSource>().notNull().default("manual"),
    // Fatia 2: origem da venda pelo link (oferta, cupom e UTM), para relatório e webhook.
    offerId: text("offer_id").notNull().default(""),
    couponCode: text("coupon_code").notNull().default(""),
    utm: text("utm").notNull().default("{}"),
    parentSaleId: text("parent_sale_id").notNull().default(""),
    // Atribuição de afiliado congelada na venda: mudar comissão depois não muda venda feita.
    affiliateLinkId: text("affiliate_link_id").notNull().default(""),
    affiliateOrganizationId: text("affiliate_organization_id").notNull().default(""),
    affiliateCommissionBp: integer("affiliate_commission_bp").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("sales_org_date").on(table.organizationId, table.soldOn),
    uniqueIndex("sales_org_code").on(table.organizationId, table.code),
  ],
);

export const leads = pgTable(
  "leads",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    catalogItemId: text("catalog_item_id").notNull(),
    name: text("name").notNull(),
    whatsapp: text("whatsapp").notNull(),
    message: text("message").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("leads_org").on(table.organizationId, table.createdAt)],
);

export const saleItems = pgTable(
  "sale_items",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    saleId: text("sale_id").notNull(),
    catalogItemId: text("catalog_item_id"),
    description: text("description").notNull(),
    kind: text("kind").notNull(),
    quantity: integer("quantity").notNull(),
    unitCents: integer("unit_cents").notNull(),
    totalCents: integer("total_cents").notNull(),
  },
  (table) => [index("sale_items_sale").on(table.organizationId, table.saleId)],
);

export const quotes = pgTable(
  "quotes",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    code: text("code").notNull(),
    // Orçamento avulso: sem cliente cadastrado até o cliente aprovar. Antes disso só há um nome e um WhatsApp para o profissional se achar.
    clientId: text("client_id"),
    contactLabel: text("contact_label").notNull().default(""),
    contactPhone: text("contact_phone").notNull().default(""),
    status: text("status").$type<QuoteStatus>().notNull(),
    quotedOn: text("quoted_on").notNull(),
    validUntil: text("valid_until").notNull(),
    serviceStart: text("service_start").notNull().default(""),
    serviceEnd: text("service_end").notNull().default(""),
    paymentKind: text("payment_kind").$type<PaymentKind>().notNull(),
    notIncluded: text("not_included").notNull().default(""),
    notes: text("notes").notNull().default(""),
    totalCents: integer("total_cents").notNull(),
    // Uma data por fato. Os contadores do painel saem daqui, sem ferramenta de análise.
    sentAt: text("sent_at"),
    viewedAt: text("viewed_at"),
    decidedAt: text("decided_at"),
    acceptedName: text("accepted_name").notNull().default(""),
    acceptedIp: text("accepted_ip").notNull().default(""),
    acceptedAgent: text("accepted_agent").notNull().default(""),
    acceptedHash: text("accepted_hash").notNull().default(""),
    saleId: text("sale_id"),
    // Pedido de ajuste do cliente. Enquanto houver um, o orçamento não pode ser aprovado. Ao reenviar, a versão sobe.
    revision: integer("revision").notNull().default(1),
    adjustmentNote: text("adjustment_note").notNull().default(""),
    adjustmentAt: text("adjustment_at"),
    // Retomada: followupFrom ancora a sequência (nulo = nunca recebe toque); a pausa é do profissional. O motivo da perda vem da recusa.
    followupFrom: text("followup_from"),
    followupPausedAt: text("followup_paused_at"),
    declineReason: text("decline_reason").$type<DeclineReason>().notNull().default(""),
    declineNote: text("decline_note").notNull().default(""),
    // Cada e-mail ao cliente sai uma vez: a confirmação da contratação e o comprovante de quitação.
    acceptanceSentAt: text("acceptance_sent_at"),
    confirmationSentAt: text("confirmation_sent_at"),
    receiptSentAt: text("receipt_sent_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("quotes_org_created").on(table.organizationId, table.createdAt), uniqueIndex("quotes_org_code").on(table.organizationId, table.code)],
);

export const quoteItems = pgTable(
  "quote_items",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    quoteId: text("quote_id").notNull(),
    position: integer("position").notNull(),
    catalogItemId: text("catalog_item_id"),
    description: text("description").notNull(),
    includes: text("includes").notNull().default(""),
    kind: text("kind").$type<LineKind>().notNull(),
    quantity: integer("quantity").notNull(),
    unitCents: integer("unit_cents").notNull(),
    removable: boolean("removable").notNull().default(false),
    chosen: boolean("chosen").notNull().default(true),
  },
  (table) => [index("quote_items_quote").on(table.organizationId, table.quoteId)],
);

// Um toque de retomada por orçamento, versão, etapa e canal. A chave única é a reserva contra envio em dobro.
export const quoteFollowups = pgTable(
  "quote_followups",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    quoteId: text("quote_id").notNull(),
    revision: integer("revision").notNull(),
    stage: text("stage").$type<FollowupStage>().notNull(),
    channel: text("channel").$type<FollowupChannel>().notNull(),
    sentAt: text("sent_at").notNull(),
  },
  (table) => [uniqueIndex("quote_followups_once").on(table.quoteId, table.revision, table.stage, table.channel), index("quote_followups_org").on(table.organizationId, table.sentAt)],
);

export const contracts = pgTable(
  "contracts",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    number: text("number").notNull(),
    clientId: text("client_id").notNull(),
    saleId: text("sale_id"),
    description: text("description").notNull(),
    totalCents: integer("total_cents").notNull(),
    startsOn: text("starts_on").notNull(),
    endsOn: text("ends_on"),
    status: text("status").notNull(),
    terms: text("terms").notNull(),
  },
  (table) => [index("contracts_org").on(table.organizationId), uniqueIndex("contracts_org_number").on(table.organizationId, table.number)],
);

export const recurrences = pgTable(
  "recurrences",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    clientId: text("client_id").notNull(),
    catalogItemId: text("catalog_item_id"),
    description: text("description").notNull(),
    amountCents: integer("amount_cents").notNull(),
    periodicity: text("periodicity").notNull(),
    startsOn: text("starts_on").notNull(),
    nextOn: text("next_on").notNull(),
    endsOn: text("ends_on"),
    status: text("status").notNull(),
  },
  (table) => [index("recurrences_org").on(table.organizationId)],
);

export const charges = pgTable(
  "charges",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    code: text("code").notNull(),
    clientId: text("client_id").notNull(),
    saleId: text("sale_id"),
    contractId: text("contract_id"),
    recurrenceId: text("recurrence_id"),
    number: integer("number"),
    count: integer("count"),
    label: text("label"),
    amountCents: integer("amount_cents").notNull(),
    paidCents: integer("paid_cents").notNull(),
    dueOn: text("due_on").notNull(),
    method: text("method").notNull(),
    status: text("status").notNull(),
    paidOn: text("paid_on"),
    asaasPaymentId: text("asaas_payment_id"),
    asaasBillingType: text("asaas_billing_type"),
    asaasInvoiceUrl: text("asaas_invoice_url"),
    asaasBankSlipUrl: text("asaas_bank_slip_url"),
    asaasIdentificationField: text("asaas_identification_field"),
    asaasPixPayload: text("asaas_pix_payload"),
    asaasPixImage: text("asaas_pix_image"),
    asaasPixExpiresAt: text("asaas_pix_expires_at"),
    asaasValueCents: integer("asaas_value_cents"),
    asaasSyncedAt: text("asaas_synced_at"),
  },
  (table) => [
    index("charges_org_due").on(table.organizationId, table.dueOn),
    uniqueIndex("charges_org_code").on(table.organizationId, table.code),
    uniqueIndex("charges_recurrence_due").on(table.recurrenceId, table.dueOn).where(sql`recurrence_id is not null`),
    uniqueIndex("charges_org_asaas_payment").on(table.organizationId, table.asaasPaymentId).where(sql`asaas_payment_id is not null`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    chargeId: text("charge_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    feeCents: integer("fee_cents").notNull().default(0),
    paidOn: text("paid_on").notNull(),
    method: text("method").notNull(),
    note: text("note").notNull(),
    idempotencyKey: text("idempotency_key"),
    reversedAt: text("reversed_at"),
  },
  (table) => [index("payments_org").on(table.organizationId, table.chargeId)],
);

export const contacts = pgTable(
  "contacts",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    clientId: text("client_id").notNull(),
    chargeId: text("charge_id"),
    channel: text("channel").notNull(),
    summary: text("summary").notNull(),
    promiseOn: text("promise_on"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("contacts_org").on(table.organizationId)],
);

export const dueChanges = pgTable("due_changes", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  chargeId: text("charge_id"),
  previousDue: text("previous_due").notNull(),
  nextDue: text("next_due").notNull(),
  createdAt: text("created_at").notNull(),
});

export type PlanCode = "gestao" | "integrado";
export type SubscriptionStatus = "teste" | "aguardando_pagamento" | "ativa" | "inadimplente" | "cancelada";
export type InvoiceStatus = "aberta" | "vencida" | "paga" | "estornada" | "cancelada";

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    planCode: text("plan_code").$type<PlanCode>().notNull(),
    status: text("status").$type<SubscriptionStatus>().notNull(),
    trialEndsOn: text("trial_ends_on").notNull(),
    periodEndsOn: text("period_ends_on").notNull(),
    asaasSubscriptionId: text("asaas_subscription_id"),
    // Desconto de campanha gravado na contratação: vale nas primeiras discountMonths mensalidades pagas.
    promotionId: text("promotion_id"),
    discountPercent: integer("discount_percent").notNull().default(0),
    discountMonths: integer("discount_months").notNull().default(0),
    // O e-mail de boas-vindas sai uma vez, quando a primeira mensalidade é paga.
    welcomeSentAt: text("welcome_sent_at"),
  },
  (table) => [
    uniqueIndex("subscriptions_organization").on(table.organizationId),
    uniqueIndex("subscriptions_asaas_subscription").on(table.asaasSubscriptionId).where(sql`asaas_subscription_id is not null`),
  ],
);

export const platformInvoices = pgTable(
  "platform_invoices",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    subscriptionId: text("subscription_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    status: text("status").$type<InvoiceStatus>().notNull(),
    dueOn: text("due_on").notNull(),
    paidOn: text("paid_on"),
    asaasPaymentId: text("asaas_payment_id"),
    invoiceUrl: text("invoice_url"),
  },
  (table) => [uniqueIndex("platform_invoices_asaas_payment").on(table.asaasPaymentId).where(sql`asaas_payment_id is not null`)],
);

export const fiscalDocuments = pgTable(
  "fiscal_documents",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    saleId: text("sale_id").notNull(),
    number: integer("number"),
    series: text("series"),
    status: text("status").notNull(),
    totalCents: integer("total_cents").notNull(),
    accessKey: text("access_key"),
    issuedAt: text("issued_at"),
    clientDocument: text("client_document"),
  },
  (table) => [uniqueIndex("fiscal_documents_org_series_number").on(table.organizationId, table.series, table.number).where(sql`${table.number} is not null`)],
);

export const stockMoves = pgTable("stock_moves", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  catalogItemId: text("catalog_item_id").notNull(),
  saleId: text("sale_id"),
  quantity: integer("quantity").notNull(),
  reason: text("reason").notNull(),
  createdAt: text("created_at").notNull(),
});

export const campaigns = pgTable("campaigns", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
});

export const campaignRecipients = pgTable("campaign_recipients", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  campaignId: text("campaign_id").notNull(),
  clientId: text("client_id").notNull(),
  phone: text("phone").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull(),
});

export const supportTickets = pgTable("support_tickets", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  contact: text("contact").notNull(),
  message: text("message").notNull(),
  createdAt: text("created_at").notNull(),
});

export const errorEvents = pgTable("error_events", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  scope: text("scope").notNull(),
  message: text("message").notNull(),
  createdAt: text("created_at").notNull(),
});

export const platformSettings = pgTable("platform_settings", {
  id: text("id").primaryKey(),
  asaasEnvironment: text("asaas_environment").$type<"sandbox" | "producao">().notNull().default("sandbox"),
  asaasApiKeyEnc: text("asaas_api_key_enc").notNull().default(""),
  asaasApiKeyHint: text("asaas_api_key_hint").notNull().default(""),
  asaasWalletId: text("asaas_wallet_id").notNull().default(""),
  asaasAccountName: text("asaas_account_name").notNull().default(""),
  asaasWebhookTokenEnc: text("asaas_webhook_token_enc").notNull().default(""),
  asaasWebhookTokenHint: text("asaas_webhook_token_hint").notNull().default(""),
  platformFeeBp: integer("platform_fee_bp").notNull().default(150),
  // Margem da plataforma sobre as taxas do Asaas: pontos-base onde o Asaas cobra percentual (cartão) e centavos onde cobra valor fixo.
  marginBp: integer("margin_bp").notNull().default(150),
  marginFixedCents: integer("margin_fixed_cents").notNull().default(100),
  priceTableAppliedVersion: text("price_table_applied_version").notNull().default(""),
  planGestaoCents: integer("plan_gestao_cents").notNull().default(4990),
  planIntegradoCents: integer("plan_integrado_cents").notNull().default(3990),
  // WhatsApp Cloud API da Meta (régua de cobrança). Token, segredo do app e token de verificação ficam cifrados.
  whatsappAccessTokenEnc: text("whatsapp_access_token_enc").notNull().default(""),
  whatsappPhoneNumberId: text("whatsapp_phone_number_id").notNull().default(""),
  whatsappAppSecretEnc: text("whatsapp_app_secret_enc").notNull().default(""),
  whatsappVerifyTokenEnc: text("whatsapp_verify_token_enc").notNull().default(""),
  smtpHost: text("smtp_host").notNull().default(""),
  smtpPort: integer("smtp_port").notNull().default(465),
  smtpUser: text("smtp_user").notNull().default(""),
  smtpPasswordEnc: text("smtp_password_enc").notNull().default(""),
  smtpFromName: text("smtp_from_name").notNull().default(""),
  // Cadastro incorporado da Meta: cada lojista conecta o próprio número. O segredo do app é o whatsappAppSecretEnc.
  metaAppId: text("meta_app_id").notNull().default(""),
  metaConfigId: text("meta_config_id").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
  updatedBy: text("updated_by").notNull().default(""),
});

export type ReminderStage = "antes" | "no_dia" | "depois" | "atraso_7" | "atraso_15";
export type ReminderVia = "" | "loja" | "plataforma";
export type ReminderStatus = "pendente" | "enviado" | "entregue" | "lido" | "falhou";

// Um lembrete por cobrança e etapa (índice único): é o que impede o envio em dobro.
export const reminderLog = pgTable(
  "reminder_log",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    chargeId: text("charge_id").notNull(),
    stage: text("stage").$type<ReminderStage>().notNull(),
    status: text("status").$type<ReminderStatus>().notNull().default("pendente"),
    attempts: integer("attempts").notNull().default(0),
    messageId: text("message_id"),
    error: text("error").notNull().default(""),
    // De qual número saiu: o do próprio lojista ("loja") ou o da plataforma ("plataforma"), que conta na cota do mês.
    via: text("via").$type<ReminderVia>().notNull().default(""),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("reminder_log_charge_stage").on(table.chargeId, table.stage),
    index("reminder_log_org").on(table.organizationId, table.createdAt),
    index("reminder_log_message").on(table.messageId),
  ],
);

export const asaasWebhookEvents = pgTable("asaas_webhook_events", {
  id: text("id").primaryKey(),
  event: text("event").notNull(),
  paymentId: text("payment_id"),
  receivedAt: text("received_at").notNull(),
  processedAt: text("processed_at"),
});

export const withdrawals = pgTable(
  "withdrawals",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    feeCents: integer("fee_cents").notNull().default(0),
    pixKey: text("pix_key").notNull(),
    pixKeyType: text("pix_key_type").notNull(),
    status: text("status").$type<WithdrawalStatus>().notNull().default("pendente"),
    asaasTransferId: text("asaas_transfer_id"),
    failReason: text("fail_reason").notNull().default(""),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("withdrawals_org").on(table.organizationId, table.createdAt)],
);

// Recibo avulso: nasce na hora, sem venda nem cobrança. Guarda o que foi digitado, não aponta para cliente cadastrado.
export const receipts = pgTable(
  "receipts",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    clientName: text("client_name").notNull(),
    clientDocument: text("client_document").notNull().default(""),
    amountCents: integer("amount_cents").notNull(),
    description: text("description").notNull(),
    // Texto do recibo gravado na emissão: mudar o texto padrão depois não altera recibos já emitidos.
    text: text("text").notNull().default(""),
    paidOn: text("paid_on").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("receipts_org").on(table.organizationId, table.createdAt)],
);

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: text("email_verified_at"),
  createdAt: text("created_at").notNull(),
});

export const userSessions = pgTable(
  "user_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("user_sessions_token").on(table.tokenHash), index("user_sessions_user").on(table.userId)],
);

export const passwordResets = pgTable(
  "password_resets",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("password_resets_token").on(table.tokenHash)],
);

export const emailVerifications = pgTable(
  "email_verifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("email_verifications_token").on(table.tokenHash)],
);

export const attempts = pgTable(
  "attempts",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    at: text("at").notNull(),
  },
  (table) => [index("attempts_key_at").on(table.key, table.at)],
);

export type FinancialEntryKind = "recebimento" | "estorno";

// Registro financeiro append-only (fundação de confiança, spec v2): cada recebimento vira um lançamento
// com bruto, taxas, líquido e a data explícita em que o dinheiro fica disponível. Correção nunca edita
// nem apaga a linha: é um lançamento de estorno, com valores negativos, apontando para o original.
export const financialEntries = pgTable(
  "financial_entries",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    chargeId: text("charge_id").notNull(),
    paymentId: text("payment_id").notNull(),
    kind: text("kind").$type<FinancialEntryKind>().notNull(),
    method: text("method").notNull(),
    grossCents: integer("gross_cents").notNull(),
    processorFeeCents: integer("processor_fee_cents").notNull(),
    platformFeeCents: integer("platform_fee_cents").notNull(),
    netCents: integer("net_cents").notNull(),
    occurredOn: text("occurred_on").notNull(),
    availableOn: text("available_on").notNull(),
    priceTableVersion: text("price_table_version").notNull(),
    reason: text("reason").notNull(),
    rule: text("rule").notNull(),
    reversesEntryId: text("reverses_entry_id"),
    sourceKey: text("source_key").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("financial_entries_org_source").on(table.organizationId, table.sourceKey),
    index("financial_entries_org_available").on(table.organizationId, table.availableOn),
    index("financial_entries_org_charge").on(table.organizationId, table.chargeId),
  ],
);

// Idempotência formal (fundação de confiança, spec v2): clique duplo, F5 e retry da mesma
// operação devolvem o mesmo recurso; a mesma chave com outro conteúdo é recusada.
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    resourceId: text("resource_id").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("idempotency_keys_org_scope_key").on(table.organizationId, table.scope, table.key)],
);

export type OutboxStatus = "pendente" | "processando" | "concluido" | "morto";

// Outbox transacional (fundação de confiança, spec v2): evento gravado na mesma transação
// do fato (ex.: recebimento), processado depois com retry e espera crescente. Esgotadas as
// tentativas, o evento fica "morto" e visível com o motivo — nunca some em silêncio.
export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    topic: text("topic").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    payload: text("payload").notNull(),
    status: text("status").$type<OutboxStatus>().notNull().default("pendente"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: text("available_at").notNull(),
    lastError: text("last_error").notNull().default(""),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    processedAt: text("processed_at"),
  },
  (table) => [
    uniqueIndex("outbox_events_org_topic_dedupe").on(table.organizationId, table.topic, table.dedupeKey),
    index("outbox_events_due").on(table.status, table.availableAt),
    index("outbox_events_org_status").on(table.organizationId, table.status),
  ],
);

export type PlatformEntryKind = "mensalidade" | "margem" | "pacote" | "minimo";

// O que entra na conta da plataforma: a mensalidade de um lojista, ou a margem de uma cobrança dele. Estorno é a mesma linha com os valores negativos.
export const platformEntries = pgTable(
  "platform_entries",
  {
    id: text("id").primaryKey(),
    asaasPaymentId: text("asaas_payment_id").notNull(),
    kind: text("kind").$type<PlatformEntryKind>().notNull(),
    reversal: boolean("reversal").notNull(),
    organizationId: text("organization_id").notNull(),
    occurredOn: text("occurred_on").notNull(),
    grossCents: integer("gross_cents").notNull(),
    asaasFeeCents: integer("asaas_fee_cents").notNull(),
    merchantCents: integer("merchant_cents").notNull(),
    platformCents: integer("platform_cents").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("platform_entries_payment").on(table.asaasPaymentId, table.reversal), index("platform_entries_occurred").on(table.occurredOn)],
);

// Empresa que usa o sistema sem pagar nada: sem mensalidade e sem margem nas cobranças. Sem endsOn, não tem prazo.
export const courtesies = pgTable("courtesies", {
  organizationId: text("organization_id").primaryKey(),
  endsOn: text("ends_on"),
  grantedBy: text("granted_by").notNull(),
  createdAt: text("created_at").notNull(),
});

// Campanha de desconto na mensalidade para quem contrata pela primeira vez entre startsOn e endsOn.
export const promotions = pgTable(
  "promotions",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    percentOff: integer("percent_off").notNull(),
    months: integer("months").notNull(),
    startsOn: text("starts_on").notNull(),
    endsOn: text("ends_on").notNull(),
    maxSignups: integer("max_signups"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("promotions_ends").on(table.endsOn)],
);

export type TemplateStatus = "pendente" | "aprovado" | "recusado";

// O WhatsApp do próprio lojista, conectado pelo cadastro incorporado da Meta. O lojista paga as mensagens direto à Meta.
export const whatsappAccounts = pgTable("whatsapp_accounts", {
  organizationId: text("organization_id").primaryKey(),
  wabaId: text("waba_id").notNull(),
  phoneNumberId: text("phone_number_id").notNull(),
  displayPhone: text("display_phone").notNull().default(""),
  accessTokenEnc: text("access_token_enc").notNull(),
  templateStatus: text("template_status").$type<TemplateStatus>().notNull().default("pendente"),
  connectedAt: text("connected_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// Um e-mail por cobrança e etapa da régua (índice único), como no WhatsApp.
export const emailReminders = pgTable(
  "email_reminders",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    chargeId: text("charge_id").notNull(),
    stage: text("stage").$type<ReminderStage>().notNull(),
    sentAt: text("sent_at").notNull(),
  },
  (table) => [uniqueIndex("email_reminders_charge_stage").on(table.chargeId, table.stage), index("email_reminders_org").on(table.organizationId, table.sentAt)],
);

export type RiskRetentionStatus = "ativa" | "liberada" | "consumida";
export type FundEntryKind = "aporte_markup" | "aporte_antecipacao" | "uso_ponte" | "recomposicao";
export type DisputeStatus = "aberta" | "defesa_enviada" | "ganha" | "perdida";

// Risco e fundo (spec v2, seção 9): retenção declarada por venda, só para conta nova/risco.
// Lojista estabelecido e limpo tem retenção zero. Cada retenção carrega valor, motivo, regra e data.
export const riskRetentions = pgTable(
  "risk_retentions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    paymentId: text("payment_id").notNull(),
    chargeId: text("charge_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    percentBp: integer("percent_bp").notNull(),
    status: text("status").$type<RiskRetentionStatus>().notNull().default("ativa"),
    reason: text("reason").notNull(),
    rule: text("rule").notNull(),
    ruleVersion: text("rule_version").notNull(),
    startsOn: text("starts_on").notNull(),
    releaseOn: text("release_on").notNull(),
    sourceKey: text("source_key").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("risk_retentions_org_source").on(table.organizationId, table.sourceKey),
    index("risk_retentions_org_status").on(table.organizationId, table.status, table.releaseOn),
  ],
);

// Fundo de garantia: margem nossa reservada (20% do markup + margem de antecipação), nunca
// dinheiro do lojista retido. Append-only; uso como ponte é lançamento negativo, recomposição é positivo.
export const guaranteeFundEntries = pgTable(
  "guarantee_fund_entries",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    paymentId: text("payment_id").notNull(),
    kind: text("kind").$type<FundEntryKind>().notNull(),
    amountCents: integer("amount_cents").notNull(),
    occurredOn: text("occurred_on").notNull(),
    reason: text("reason").notNull(),
    sourceKey: text("source_key").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("guarantee_fund_org_source").on(table.organizationId, table.sourceKey),
    index("guarantee_fund_occurred").on(table.occurredOn),
  ],
);

// Chargeback/disputa: alerta, prazo e defesa em 1 clique com as evidências que a plataforma já tem.
export const disputes = pgTable(
  "disputes",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    paymentId: text("payment_id").notNull(),
    chargeId: text("charge_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    status: text("status").$type<DisputeStatus>().notNull().default("aberta"),
    openedOn: text("opened_on").notNull(),
    deadlineOn: text("deadline_on").notNull(),
    evidence: text("evidence").notNull().default("[]"),
    defenseSentAt: text("defense_sent_at"),
    sourceKey: text("source_key").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("disputes_org_source").on(table.organizationId, table.sourceKey),
    index("disputes_org_status").on(table.organizationId, table.status, table.openedOn),
  ],
);


// Fatia 2 cadastro grandes players: ofertas, cupons e vários bumps por produto.
export const catalogOffers = pgTable("catalog_offers", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), catalogItemId: text("catalog_item_id").notNull(),
  name: text("name").notNull(), priceCents: integer("price_cents").notNull(), anchorPriceCents: integer("anchor_price_cents"),
  maxInstallments: integer("max_installments").notNull().default(1), active: boolean("active").notNull().default(true), createdAt: text("created_at").notNull(),
}, (t) => [index("catalog_offers_item").on(t.organizationId, t.catalogItemId)]);
export const catalogCoupons = pgTable("catalog_coupons", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), catalogItemId: text("catalog_item_id").notNull(),
  code: text("code").notNull(), kind: text("kind").notNull(), value: integer("value").notNull(),
  validFrom: text("valid_from").notNull().default(""), validUntil: text("valid_until").notNull().default(""),
  maxUses: integer("max_uses"), usedCount: integer("used_count").notNull().default(0), active: boolean("active").notNull().default(true), createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("catalog_coupons_code").on(t.organizationId, t.catalogItemId, t.code)]);
export const catalogBumps = pgTable("catalog_bumps", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), catalogItemId: text("catalog_item_id").notNull(), bumpItemId: text("bump_item_id").notNull(), sortOrder: integer("sort_order").notNull().default(0),
}, (t) => [uniqueIndex("catalog_bumps_pair").on(t.organizationId, t.catalogItemId, t.bumpItemId)]);

export const memberModules = pgTable("member_modules", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), catalogItemId: text("catalog_item_id").notNull(),
  title: text("title").notNull(), sortOrder: integer("sort_order").notNull().default(0), active: boolean("active").notNull().default(true),
  releaseAfterDays: integer("release_after_days").notNull().default(0), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull().default(""),
}, (t) => [index("member_modules_item").on(t.organizationId, t.catalogItemId, t.sortOrder)]);

export const memberContents = pgTable("member_contents", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), catalogItemId: text("catalog_item_id").notNull(),
  moduleId: text("module_id").notNull().default(""), kind: text("kind").notNull().default("link"),
  title: text("title").notNull(), url: text("url").notNull().default(""), text: text("text").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0), active: boolean("active").notNull().default(true),
  releaseAfterDays: integer("release_after_days").notNull().default(0), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull().default(""),
}, (t) => [index("member_contents_item").on(t.organizationId, t.catalogItemId, t.sortOrder)]);

// Conta do comprador/aluno, separada da conta do lojista: mesmo e-mail pode comprar e vender sem misturar sessões.
export const buyerUsers = pgTable("buyer_users", {
  id: text("id").primaryKey(), email: text("email").notNull(), name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull().default(""), emailVerifiedAt: text("email_verified_at"), createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("buyer_users_email").on(t.email)]);
export const buyerSessions = pgTable("buyer_sessions", {
  id: text("id").primaryKey(), buyerId: text("buyer_id").notNull(), tokenHash: text("token_hash").notNull(),
  expiresAt: text("expires_at").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("buyer_sessions_token").on(t.tokenHash), index("buyer_sessions_buyer").on(t.buyerId)]);
export const buyerMagicLinks = pgTable("buyer_magic_links", {
  id: text("id").primaryKey(), buyerId: text("buyer_id").notNull(), tokenHash: text("token_hash").notNull(),
  expiresAt: text("expires_at").notNull(), usedAt: text("used_at"), createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("buyer_magic_links_token").on(t.tokenHash)]);
export const buyerProgress = pgTable("buyer_progress", {
  id: text("id").primaryKey(), buyerId: text("buyer_id").notNull(), contentId: text("content_id").notNull(),
  completedAt: text("completed_at").notNull(),
}, (t) => [uniqueIndex("buyer_progress_once").on(t.buyerId, t.contentId)]);


// Fatia 4b: créditos pré-pagos de WhatsApp. Lote guarda validade; ledger append-only
// registra crédito, reserva, consumo só na entrega, liberação em falha e expiração.
export type WhatsAppCreditKind = "marketing" | "utilidade" | "atendimento";
export type WhatsAppCreditEntryKind = "credito" | "reserva" | "consumo" | "liberacao" | "expiracao" | "aviso_expiracao";
export const whatsappSettings = pgTable("whatsapp_settings", {
  organizationId: text("organization_id").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  recoveryEnabled: boolean("recovery_enabled").notNull().default(false),
  senderMode: text("sender_mode").$type<"plataforma" | "lojista">().notNull().default("plataforma"),
  templateMarketing: text("template_marketing").notNull().default(""),
  templateUtility: text("template_utility").notNull().default(""),
  templateService: text("template_service").notNull().default(""),
  templateLanguage: text("template_language").notNull().default("pt_BR"),
  dailyCap: integer("daily_cap").notNull().default(200),
  automationActiveUntil: text("automation_active_until").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(""),
});
export const whatsappCreditLots = pgTable("whatsapp_credit_lots", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(),
  kind: text("kind").$type<WhatsAppCreditKind>().notNull(), source: text("source").notNull(),
  quantity: integer("quantity").notNull(), expiresAt: text("expires_at").notNull(),
  sourceKey: text("source_key").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("whatsapp_lots_org_source").on(t.organizationId, t.sourceKey), index("whatsapp_lots_org_kind_expiry").on(t.organizationId, t.kind, t.expiresAt)]);
export const whatsappCreditEntries = pgTable("whatsapp_credit_entries", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), lotId: text("lot_id").notNull(),
  kind: text("kind").$type<WhatsAppCreditKind>().notNull(), entryKind: text("entry_kind").$type<WhatsAppCreditEntryKind>().notNull(),
  quantity: integer("quantity").notNull(), messageId: text("message_id").notNull().default(""),
  reason: text("reason").notNull().default(""), sourceKey: text("source_key").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("whatsapp_entries_org_source").on(t.organizationId, t.sourceKey), index("whatsapp_entries_org_lot").on(t.organizationId, t.lotId), index("whatsapp_entries_message").on(t.messageId)]);
export const whatsappCreditOrders = pgTable("whatsapp_credit_orders", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), packageCode: text("package_code").notNull(),
  kind: text("kind").$type<WhatsAppCreditKind>().notNull(), quantity: integer("quantity").notNull(), amountCents: integer("amount_cents").notNull(),
  status: text("status").$type<"pendente" | "pago" | "cancelado">().notNull().default("pendente"),
  paymentRef: text("payment_ref").notNull().default(""), createdAt: text("created_at").notNull(), paidAt: text("paid_at"),
}, (t) => [index("whatsapp_orders_org").on(t.organizationId, t.createdAt)]);
export const whatsappMessages = pgTable("whatsapp_messages", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), clientId: text("client_id").notNull().default(""),
  chargeId: text("charge_id").notNull().default(""), saleId: text("sale_id").notNull().default(""),
  kind: text("kind").$type<WhatsAppCreditKind>().notNull(), purpose: text("purpose").notNull(), templateName: text("template_name").notNull().default(""),
  toPhone: text("to_phone").notNull(), parameters: text("parameters").notNull().default("[]"),
  status: text("status").notNull().default("pendente"), providerMessageId: text("provider_message_id").notNull().default(""),
  creditLotId: text("credit_lot_id").notNull().default(""), reservationCycle: integer("reservation_cycle").notNull().default(0),
  attempts: integer("attempts").notNull().default(0), error: text("error").notNull().default(""), dedupeKey: text("dedupe_key").notNull(),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(), deliveredAt: text("delivered_at"), readAt: text("read_at"),
}, (t) => [uniqueIndex("whatsapp_messages_org_dedupe").on(t.organizationId, t.dedupeKey), index("whatsapp_messages_provider").on(t.providerMessageId), index("whatsapp_messages_org_status").on(t.organizationId, t.status, t.createdAt)]);

// Cobrança da plataforma ao lojista (execução 23/12/2026): créditos WhatsApp avulsos,
// Pacote Automação do mês e diferença do mínimo mensal. Nasce pendente, sem débito
// surpresa; só o pagamento confirmado no processador libera crédito/competência.
// referenceKey é a chave idempotente (pedido, competência) e vira o externalReference
// "plat:<id>" no processador. Nota da plataforma é só sobre estes valores recebidos.
export type PlatformChargeKind = "creditos" | "automacao" | "minimo";
export type PlatformChargeStatus = "pendente" | "pago" | "vencido" | "cancelado" | "estornado";
export const platformCharges = pgTable("platform_charges", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(),
  kind: text("kind").$type<PlatformChargeKind>().notNull(),
  referenceKey: text("reference_key").notNull(),
  description: text("description").notNull(),
  amountCents: integer("amount_cents").notNull(),
  // Abatimento já aplicado (mínimo mensal): taxas do mês que cobriram parte do mínimo.
  offsetCents: integer("offset_cents").notNull().default(0),
  status: text("status").$type<PlatformChargeStatus>().notNull().default("pendente"),
  asaasPaymentId: text("asaas_payment_id").notNull().default(""),
  invoiceUrl: text("invoice_url").notNull().default(""),
  dueOn: text("due_on").notNull(),
  paidOn: text("paid_on"),
  createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull().default(""),
}, (t) => [
  uniqueIndex("platform_charges_org_reference").on(t.organizationId, t.referenceKey),
  index("platform_charges_org_status").on(t.organizationId, t.status, t.createdAt),
  index("platform_charges_asaas_payment").on(t.asaasPaymentId),
]);

// Mediação de cancelamento/reembolso ponta a ponta: fila fechada do pedido do
// comprador até o débito do lojista. Snapshot dos valores da venda no pedido
// (bruto, processador, markup, líquido) para a conta do reembolso não depender
// de tabela de preço futura. sourceKey idempotente por pedido aberto.
export type RefundRequestStatus =
  | "aguardando_lojista"
  | "mediacao_com_prova"
  | "processando_reembolso"
  | "reembolsado"
  | "encerrado";
export type RefundReturnStatus = "nao_aplicavel" | "aguardando_devolucao" | "devolvido" | "nao_devolvido";
export const refundRequests = pgTable("refund_requests", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  chargeId: text("charge_id").notNull(),
  saleId: text("sale_id"),
  clientId: text("client_id").notNull(),
  paymentId: text("payment_id").notNull().default(""),
  buyerEmail: text("buyer_email").notNull(),
  reason: text("reason").notNull(),
  description: text("description").notNull().default(""),
  status: text("status").$type<RefundRequestStatus>().notNull().default("aguardando_lojista"),
  // Valor pedido pelo comprador (parcial é permitido); o executado pode ser menor.
  amountCents: integer("amount_cents").notNull(),
  grossCents: integer("gross_cents").notNull(),
  processorFeeCents: integer("processor_fee_cents").notNull().default(0),
  platformFeeCents: integer("platform_fee_cents").notNull().default(0),
  netCents: integer("net_cents").notNull().default(0),
  productKind: text("product_kind").notNull().default(""),
  digitalConsumed: boolean("digital_consumed").notNull().default(false),
  returnStatus: text("return_status").$type<RefundReturnStatus>().notNull().default("nao_aplicavel"),
  returnNote: text("return_note").notNull().default(""),
  legalRegret: boolean("legal_regret").notNull().default(false),
  requestedAt: text("requested_at").notNull(),
  receivedAt: text("received_at").notNull(),
  merchantDeadlineAt: text("merchant_deadline_at"),
  merchantAction: text("merchant_action").notNull().default(""),
  merchantNote: text("merchant_note").notNull().default(""),
  merchantRespondedAt: text("merchant_responded_at"),
  refundedCents: integer("refunded_cents").notNull().default(0),
  merchantDebitCents: integer("merchant_debit_cents").notNull().default(0),
  markupReturnedCents: integer("markup_returned_cents").notNull().default(0),
  processorCostCents: integer("processor_cost_cents").notNull().default(0),
  decisionNote: text("decision_note").notNull().default(""),
  sourceKey: text("source_key").notNull(),
  decidedAt: text("decided_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull().default(""),
}, (t) => [
  uniqueIndex("refund_requests_org_source").on(t.organizationId, t.sourceKey),
  index("refund_requests_org_status").on(t.organizationId, t.status, t.merchantDeadlineAt),
  index("refund_requests_charge").on(t.chargeId, t.status),
  index("refund_requests_buyer").on(t.buyerEmail, t.createdAt),
]);

// Vitrine/afiliados/anti-pirataria (25/12/2026).
export type AffiliateLinkStatus = "pendente" | "aprovada" | "recusada" | "suspensa";
export const affiliateLinks = pgTable("affiliate_links", {
  id: text("id").primaryKey(),
  merchantOrganizationId: text("merchant_organization_id").notNull(),
  catalogItemId: text("catalog_item_id").notNull(),
  affiliateOrganizationId: text("affiliate_organization_id").notNull(),
  code: text("code").notNull(),
  commissionBp: integer("commission_bp").notNull(),
  status: text("status").$type<AffiliateLinkStatus>().notNull().default("pendente"),
  decisionNote: text("decision_note").notNull().default(""),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at").notNull().default(""),
}, (t) => [
  uniqueIndex("affiliate_links_code").on(t.code),
  uniqueIndex("affiliate_links_once").on(t.catalogItemId, t.affiliateOrganizationId),
  index("affiliate_links_merchant").on(t.merchantOrganizationId, t.status),
  index("affiliate_links_affiliate").on(t.affiliateOrganizationId, t.status),
]);

export type AffiliateCommissionStatus = "aguardando_janela" | "liberada" | "cancelada" | "debitada";
export const affiliateCommissions = pgTable("affiliate_commissions", {
  id: text("id").primaryKey(),
  merchantOrganizationId: text("merchant_organization_id").notNull(),
  affiliateOrganizationId: text("affiliate_organization_id").notNull(),
  affiliateLinkId: text("affiliate_link_id").notNull(),
  catalogItemId: text("catalog_item_id").notNull().default(""),
  saleId: text("sale_id").notNull().default(""),
  chargeId: text("charge_id").notNull(),
  paymentId: text("payment_id").notNull(),
  grossCents: integer("gross_cents").notNull(),
  processorFeeCents: integer("processor_fee_cents").notNull().default(0),
  platformFeeCents: integer("platform_fee_cents").notNull().default(0),
  netCents: integer("net_cents").notNull(),
  commissionBp: integer("commission_bp").notNull(),
  commissionCents: integer("commission_cents").notNull(),
  merchantCents: integer("merchant_cents").notNull(),
  status: text("status").$type<AffiliateCommissionStatus>().notNull().default("aguardando_janela"),
  paidOn: text("paid_on").notNull(),
  availableOn: text("available_on").notNull(),
  sourceKey: text("source_key").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull().default(""),
}, (t) => [
  uniqueIndex("affiliate_commissions_source").on(t.sourceKey),
  index("affiliate_commissions_affiliate").on(t.affiliateOrganizationId, t.availableOn),
  index("affiliate_commissions_merchant").on(t.merchantOrganizationId, t.createdAt),
  index("affiliate_commissions_payment").on(t.paymentId),
]);

export const contentReports = pgTable("content_reports", {
  id: text("id").primaryKey(),
  protocol: text("protocol").notNull(),
  merchantOrganizationId: text("merchant_organization_id").notNull(),
  catalogItemId: text("catalog_item_id").notNull(),
  reporterName: text("reporter_name").notNull(),
  reporterEmail: text("reporter_email").notNull(),
  originalWork: text("original_work").notNull(),
  evidence: text("evidence").notNull(),
  goodFaith: boolean("good_faith").notNull().default(false),
  status: text("status").notNull().default("recebida"),
  defense: text("defense").notNull().default(""),
  defenseAt: text("defense_at").notNull().default(""),
  decision: text("decision").notNull().default(""),
  sanction: text("sanction").notNull().default(""),
  decidedBy: text("decided_by").notNull().default(""),
  decidedAt: text("decided_at").notNull().default(""),
  appeal: text("appeal").notNull().default(""),
  appealAt: text("appeal_at").notNull().default(""),
  appealDecision: text("appeal_decision").notNull().default(""),
  appealDecidedBy: text("appeal_decided_by").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull().default(""),
}, (t) => [
  uniqueIndex("content_reports_protocol").on(t.protocol),
  index("content_reports_merchant").on(t.merchantOrganizationId, t.status),
  index("content_reports_item").on(t.catalogItemId, t.status),
]);

// Trilha append-only de moderação: quem fez o quê, quando e por quê.
export const moderationEvents = pgTable("moderation_events", {
  id: text("id").primaryKey(),
  reportId: text("report_id").notNull().default(""),
  merchantOrganizationId: text("merchant_organization_id").notNull(),
  catalogItemId: text("catalog_item_id").notNull().default(""),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  reason: text("reason").notNull().default(""),
  createdAt: text("created_at").notNull(),
}, (t) => [index("moderation_events_merchant").on(t.merchantOrganizationId, t.createdAt), index("moderation_events_report").on(t.reportId)]);

export const acceptanceLogs = pgTable("acceptance_logs", {
  id: text("id").primaryKey(), userId: text("user_id").notNull(), email: text("email").notNull(),
  version: text("version").notNull(), itemsHash: text("items_hash").notNull(), ip: text("ip").notNull().default(""),
  userAgent: text("user_agent").notNull().default(""), createdAt: text("created_at").notNull(),
}, (t) => [index("acceptance_logs_user").on(t.userId, t.createdAt)]);
export const riskEvents = pgTable("risk_events", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), level: integer("level").notNull(),
  score: integer("score").notNull(), reason: text("reason").notNull(), rule: text("rule").notNull(),
  amountCents: integer("amount_cents").notNull().default(0), snapshot: text("snapshot").notNull().default("{}"),
  defense: text("defense").notNull().default(""), defenseAt: text("defense_at").notNull().default(""),
  decision: text("decision").notNull().default(""), decidedBy: text("decided_by").notNull().default(""),
  appeal: text("appeal").notNull().default(""), appealAt: text("appeal_at").notNull().default(""),
  appealDecision: text("appeal_decision").notNull().default(""), appealDecidedBy: text("appeal_decided_by").notNull().default(""),
  nextReviewOn: text("next_review_on").notNull().default(""), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull().default(""),
}, (t) => [index("risk_events_org").on(t.organizationId, t.createdAt)]);
export const bannedIdentifiers = pgTable("banned_identifiers", {
  id: text("id").primaryKey(), organizationId: text("organization_id").notNull(), kind: text("kind").notNull(),
  valueHash: text("value_hash").notNull(), reason: text("reason").notNull(), reviewOn: text("review_on").notNull(), createdAt: text("created_at").notNull(),
}, (t) => [uniqueIndex("banned_identifiers_once").on(t.kind, t.valueHash), index("banned_identifiers_review").on(t.reviewOn)]);
