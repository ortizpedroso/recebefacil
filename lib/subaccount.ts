import { eq } from "drizzle-orm";
import { ACCOUNT_STATUS_EVENTS, createAsaasClient, type AsaasAccountDocument, type AsaasClient, type NewAccount, type TaxRegime } from "./asaas";
import { trustedOrigin } from "./app-origin";
import { assertCanReceiveOnline } from "./billing";
import { decryptSecret, encryptSecret } from "./crypto";
import type { DB } from "./db";
import { documentKind } from "./documents";
import { DomainError } from "./errors";
import { cents, parseReais } from "./money";
import { loadPlatformSettings, platformClientFor, platformReady, type PlatformSettingsRow } from "./platform-settings";
import { organizations, type SubaccountStatus } from "./schema";

type Org = typeof organizations.$inferSelect;

export const SUBACCOUNT_LABEL: Record<SubaccountStatus, string> = {
  "": "Sem conta",
  pendente: "Aguardando validação",
  em_analise: "Em análise no Asaas",
  aprovada: "Aprovada",
  reprovada: "Reprovada",
  encerrada: "Encerrada",
};

const COMPANY_TYPES = ["MEI", "LIMITED", "INDIVIDUAL", "ASSOCIATION"] as const;
const TAX_REGIMES = ["MEI", "NATIONAL_SIMPLE", "NORMAL_REGIME", "UNKNOWN"] as const;
const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");
const field = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

// O formulário vira exatamente o que o Asaas aceita. Cada recusa diz o campo, para a pessoa não adivinhar.
export function parseSubaccountForm(raw: Record<string, unknown>, company: { name: string; email: string }): NewAccount {
  const cpfCnpj = digits(raw.document);
  const kind = documentKind(cpfCnpj);
  if (!kind) throw new DomainError("Informe um CPF ou CNPJ válido.");
  const name = field(raw.name, 100) || company.name;
  if (name.length < 2) throw new DomainError("Informe o nome do titular da conta.");
  const email = field(raw.email, 200) || company.email;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new DomainError("Informe um e-mail válido. O Asaas manda o acesso da conta para ele.");
  const loginEmail = field(raw.loginEmail, 200) || email;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)) throw new DomainError("Informe um e-mail de login válido para a conta.");
  const birthDate = field(raw.birthDate, 10);
  if (kind === "pf" && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) throw new DomainError("Para CPF, informe a data de nascimento.");
  const companyType = field(raw.companyType, 20);
  if (kind === "pj" && !(COMPANY_TYPES as readonly string[]).includes(companyType)) throw new DomainError("Escolha o tipo de empresa.");
  // taxRegime só vale para CNPJ. Sem escolha, MEI deriva do tipo; o resto fica de fora em vez de chutar regime.
  const taxRegime = field(raw.taxRegime, 20);
  if (kind === "pj" && taxRegime && !(TAX_REGIMES as readonly string[]).includes(taxRegime)) throw new DomainError("Escolha o regime tributário.");
  const mobilePhone = digits(raw.phone);
  if (mobilePhone.length !== 10 && mobilePhone.length !== 11) throw new DomainError("Informe o celular com DDD.");
  let income: number;
  try {
    income = parseReais(String(raw.income ?? ""));
  } catch {
    throw new DomainError("Informe o faturamento mensal, por exemplo 5.000,00.");
  }
  if (income <= 0) throw new DomainError("Informe o faturamento mensal, por exemplo 5.000,00.");
  const postalCode = digits(raw.zip);
  if (postalCode.length !== 8) throw new DomainError("Informe o CEP com 8 números.");
  const address = field(raw.street, 120);
  const addressNumber = field(raw.number, 20);
  const province = field(raw.district, 80);
  if (!address || !addressNumber || !province) throw new DomainError("Informe rua, número e bairro.");
  const complement = field(raw.complement, 80);
  return {
    name,
    email,
    loginEmail,
    cpfCnpj,
    ...(kind === "pf"
      ? { birthDate }
      : {
          companyType: companyType as NewAccount["companyType"],
          ...(taxRegime ? { taxRegime: taxRegime as TaxRegime } : companyType === "MEI" ? { taxRegime: "MEI" as TaxRegime } : {}),
        }),
    mobilePhone,
    incomeValueCents: cents(income),
    address,
    addressNumber,
    ...(complement ? { complement } : {}),
    province,
    postalCode,
  };
}

export function statusFromAsaas(general: string): SubaccountStatus {
  if (general === "APPROVED") return "aprovada";
  if (general === "REJECTED") return "reprovada";
  if (general === "AWAITING_APPROVAL") return "em_analise";
  return "pendente";
}

export function subaccountClient(org: Pick<Org, "asaasAccountKeyEnc">, settings: PlatformSettingsRow, fetchImpl?: typeof fetch): AsaasClient | null {
  if (!org.asaasAccountKeyEnc) return null;
  return createAsaasClient({ apiKey: decryptSecret(org.asaasAccountKeyEnc), environment: settings.asaasEnvironment, fetch: fetchImpl });
}


// BaaS (antigo white-label) só existe depois que o gerente do Asaas alinha e habilita a operação;
// criar conta sem essa habilitação gera subconta fora da estrutura BaaS. Por isso o payload BaaS
// (webhooks na criação + chave com menor privilégio) só sai com ASAAS_BAAS_ENABLED ligado, e a
// abertura falha fechada se faltar origem pública, token do webhook ou e-mail da plataforma:
// nunca nasce conta "quase BaaS" em silêncio. Sem a flag, o fluxo atual segue igual.
export type BaasConfig = { webhookUrl: string; webhookToken: string; webhookEmail: string };

export function baasEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ["1", "true"].includes((env.ASAAS_BAAS_ENABLED ?? "").trim().toLowerCase());
}

// Monta a configuração BaaS a partir do que já existe: APP_ORIGIN, token do webhook da tela
// Plataforma (cifrado) e o primeiro e-mail de PLATFORM_OWNER_EMAILS para avisos do webhook.
export function baasConfigFrom(settings: PlatformSettingsRow, env: Record<string, string | undefined> = process.env): BaasConfig {
  const origin = trustedOrigin(env);
  const missing: string[] = [];
  if (!origin || !origin.startsWith("https://")) missing.push("APP_ORIGIN pública em HTTPS");
  let webhookToken = "";
  try {
    webhookToken = settings.asaasWebhookTokenEnc ? decryptSecret(settings.asaasWebhookTokenEnc) : "";
  } catch {
    webhookToken = "";
  }
  if (webhookToken.length < 32 || webhookToken.length > 255) missing.push("token do webhook na tela Plataforma");
  const webhookEmail = (env.PLATFORM_OWNER_EMAILS ?? "").split(",").map((value) => value.trim()).filter(Boolean)[0] ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(webhookEmail)) missing.push("PLATFORM_OWNER_EMAILS");
  if (missing.length) {
    throw new DomainError(`BaaS ligado, mas falta configurar: ${missing.join(", ")}. A conta não foi aberta.`);
  }
  return { webhookUrl: `${origin}/api/webhooks/asaas`, webhookToken, webhookEmail };
}

// Só os eventos de situação cadastral vão no webhook da subconta: as cobranças nascem na conta da
// plataforma (split para a carteira), então evento de pagamento continua vindo de lá, sem duplicar.
// A chave da subconta recebe só o que a plataforma usa em nome dela hoje: status, documentos,
// saldo e saque. Recurso novo (antecipação, nota) pede permissão nova na chave, não chave aberta.
export function withBaasPayload(input: NewAccount, baas: BaasConfig): NewAccount {
  return {
    ...input,
    webhooks: [
      {
        name: "RecebeFácil - situação da conta",
        url: baas.webhookUrl,
        email: baas.webhookEmail,
        sendType: "SEQUENTIALLY",
        interrupted: false,
        enabled: true,
        apiVersion: 3,
        authToken: baas.webhookToken,
        events: [...ACCOUNT_STATUS_EVENTS],
      },
    ],
    accessTokenConfig: {
      name: "RecebeFácil",
      permissions: [
        { name: "ACCOUNT_INFO", scope: "READ" },
        { name: "ACCOUNT_DOCUMENT", scope: "READ_WRITE" },
        { name: "FINANCIAL_TRANSACTION", scope: "READ" },
        { name: "TRANSFER", scope: "READ_WRITE" },
      ],
    },
  };
}

// Webhook ACCOUNT_STATUS_*: o evento manda nos casos finais; nos demais, vale o general atual.
// null = evento que não muda o status guardado (aviso de expiração próxima, encerramento agendado).
export function statusFromAccountEvent(event: string, general: string | null | undefined): SubaccountStatus | null {
  if (event === "ACCOUNT_STATUS_DISABLED") return "encerrada";
  if (event === "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED") return "aprovada";
  if (event === "ACCOUNT_STATUS_GENERAL_APPROVAL_REJECTED") return "reprovada";
  if (event === "ACCOUNT_STATUS_GENERAL_APPROVAL_AWAITING_APPROVAL") return "em_analise";
  if (event === "ACCOUNT_STATUS_GENERAL_APPROVAL_PENDING") return "pendente";
  // Confirmação anual vencida é pendência mesmo com general APPROVED (documentação do Asaas).
  if (event === "ACCOUNT_STATUS_COMMERCIAL_INFO_EXPIRED") return "pendente";
  if (event === "ACCOUNT_STATUS_COMMERCIAL_INFO_EXPIRING_SOON") return null;
  if (event === "ACCOUNT_STATUS_DISABLE_SCHEDULED" || event === "ACCOUNT_STATUS_DISABLE_SCHEDULE_CANCELLED") return null;
  return general ? statusFromAsaas(general) : null;
}

// Aplica o evento na empresa dona da subconta. Conta desconhecida ou evento sem mudança: nada muda.
export async function applyAccountStatusEvent(db: DB, accountId: string, event: string, general: string | null | undefined): Promise<boolean> {
  const status = statusFromAccountEvent(event, general);
  if (!status) return false;
  const [org] = await db.select({ id: organizations.id, asaasAccountStatus: organizations.asaasAccountStatus }).from(organizations).where(eq(organizations.asaasAccountId, accountId));
  if (!org) return false;
  if (org.asaasAccountStatus !== status) await db.update(organizations).set({ asaasAccountStatus: status }).where(eq(organizations.id, org.id));
  return true;
}

export type SubaccountDocuments = { documents: AsaasAccountDocument[]; onboardingUrl: string | null; pending: number };

// Documentos pendentes para a tela mostrar o próximo passo. onboardingUrl é o link externo do
// Asaas (documento e selfie); sem ele, o documento espera envio pela API, que é fatia própria.
export async function loadSubaccountDocuments(org: Org, settings: PlatformSettingsRow, fetchImpl?: typeof fetch): Promise<SubaccountDocuments | null> {
  const client = subaccountClient(org, settings, fetchImpl);
  if (!client || org.asaasAccountStatus === "aprovada" || org.asaasAccountStatus === "encerrada") return null;
  const documents = await client.getAccountDocuments();
  const pendingDocuments = documents.filter((document) => document.status !== "APPROVED");
  return {
    documents,
    onboardingUrl: pendingDocuments.find((document) => document.onboardingUrl)?.onboardingUrl ?? null,
    pending: pendingDocuments.length,
  };
}

// A conta nasce pela chave da plataforma. O Asaas devolve a chave da subconta uma única vez: ela é cifrada antes de tocar o banco.
export async function openSubaccount(db: DB, organizationId: string, raw: Record<string, unknown>, fetchImpl?: typeof fetch, options: { baas?: BaasConfig | null; env?: Record<string, string | undefined> } = {}): Promise<{ status: SubaccountStatus }> {
  const settings = await loadPlatformSettings(db);
  if (!platformReady(settings)) throw new DomainError("O recebimento pelo Asaas ainda não está disponível.");
  await assertCanReceiveOnline(db, organizationId);
  const [org] = await db.select().from(organizations).where(eq(organizations.id, organizationId));
  if (!org) throw new DomainError("Empresa não encontrada.");
  if (org.asaasAccountId) throw new DomainError("Sua conta de recebimento já foi aberta.");
  if (org.asaasWalletId) throw new DomainError("Sua empresa já recebe por uma conta Asaas ligada. Desligue-a antes de abrir outra.");
  const parsed = parseSubaccountForm(raw, { name: org.legalName || org.tradeName, email: org.email });
  // baas explícito nos testes; em produção, a flag decide e a configuração vem do que já existe.
  const baas = options.baas !== undefined ? options.baas : baasEnabled(options.env) ? baasConfigFrom(settings, options.env) : null;
  const input = baas ? withBaasPayload(parsed, baas) : parsed;
  const account = await platformClientFor(settings, fetchImpl).createAccount(input);
  await db
    .update(organizations)
    .set({
      asaasAccountId: account.id,
      asaasAccountKeyEnc: encryptSecret(account.apiKey),
      asaasAccountStatus: "pendente",
      asaasWalletId: account.walletId,
      asaasAccountName: input.name,
      receivingMode: "integrado",
      ...(org.document ? {} : { document: input.cpfCnpj }),
    })
    .where(eq(organizations.id, organizationId));
  return { status: "pendente" };
}

// Lido a cada visita à tela: converge para o que o Asaas diz, sem depender de webhook.
export async function refreshSubaccountStatus(db: DB, org: Org, settings: PlatformSettingsRow, fetchImpl?: typeof fetch): Promise<SubaccountStatus> {
  const client = subaccountClient(org, settings, fetchImpl);
  if (!client || org.asaasAccountStatus === "aprovada" || org.asaasAccountStatus === "encerrada") return org.asaasAccountStatus;
  const status = statusFromAsaas((await client.getAccountStatus()).general);
  if (status !== org.asaasAccountStatus) await db.update(organizations).set({ asaasAccountStatus: status }).where(eq(organizations.id, org.id));
  return status;
}
