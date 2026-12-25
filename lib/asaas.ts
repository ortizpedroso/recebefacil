import { z } from "zod";
import { cents, type Cents } from "./money";

export type AsaasEnvironment = "sandbox" | "producao";

export const ASAAS_BASE_URL: Record<AsaasEnvironment, string> = {
  sandbox: "https://api-sandbox.asaas.com/v3",
  producao: "https://api.asaas.com/v3",
};

export type AsaasErrorKind = "config" | "network" | "timeout" | "auth" | "notfound" | "rejected" | "ratelimit" | "server" | "response";

// A mensagem já nasce limpa e em português: pode ir direto para a tela e para o log, e nunca leva a chave.
export class AsaasError extends Error {
  constructor(
    readonly kind: AsaasErrorKind,
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "AsaasError";
  }
}

const FIXED_MESSAGES = {
  config: "O Asaas ainda não está configurado.",
  network: "Não foi possível falar com o Asaas. Confira a conexão e tente de novo.",
  timeout: "O Asaas demorou demais para responder. Tente de novo.",
  auth: "O Asaas não aceitou a chave de API. Confira a chave e se o ambiente (sandbox ou produção) é o certo.",
  notfound: "O Asaas não encontrou o que foi pedido.",
  ratelimit: "O Asaas pediu para esperar um pouco. Tente de novo em instantes.",
  server: "O Asaas está fora do ar agora. Tente de novo em instantes.",
  response: "O Asaas respondeu algo que não esperávamos. Tente de novo.",
} as const;

// Recusas de acesso que têm causa conhecida e um passo certo no painel do Asaas, em vez de culpar a chave.
const ACCESS_MESSAGES: Record<string, string> = {
  not_allowed_ip:
    "O Asaas bloqueou o acesso porque o IP deste servidor não está na lista de IPs autorizados da conta. No Asaas, abra Integrações, Mecanismos de segurança, Lista de IPs autorizados e adicione o IP de saída do servidor.",
  invalid_environment: "A chave de API é de outro ambiente. Chave com _prod_ é de Produção, e chave com _hmlg_ é de Sandbox.",
};

// Dinheiro é centavo inteiro por dentro. Só a fronteira com o Asaas fala em reais com duas casas.
export function toReais(value: Cents): number {
  return value / 100;
}

export function fromReais(value: number): Cents {
  return cents(Math.round(value * 100));
}

// O Asaas informa horários de Brasília, que não têm horário de verão desde 2019.
function isoFromAsaasDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/.exec(value.trim());
  const date = new Date(local ? `${local[1]}T${local[2]}-03:00` : value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const text = z.string().nullish();

const splitSchema = z.object({
  fixedValue: z.number().nullish(),
  totalFixedValue: z.number().nullish(),
  totalValue: z.number().nullish(),
  percentualValue: z.number().nullish(),
});

// Semântica oficial do Asaas (docs.asaas.com/docs/split-em-parcelamentos): totalFixedValue é o
// valor TOTAL do parcelamento, que o Asaas distribui entre as parcelas (diferença de arredondamento
// na última); fixedValue é por parcela; percentualValue incide sobre o netValue de cada parcela.
// Cada parcela é uma cobrança própria (docs.asaas.com/docs/criar-uma-cobranca-parcelada), então a
// leitura precisa distinguir: se o totalFixedValue cabe no líquido DESTA cobrança, ele é o repasse
// desta cobrança (não dividir — dividir creditava só 1/N ao lojista e inflava a receita da
// plataforma); se não cabe, esta cobrança é uma parcela e o repasse dela é a sua fração do total,
// com a sobra de centavos na última parcela, como o Asaas distribui.
function splitTotal(shares: z.infer<typeof splitSchema>[], netValue: number, installments: number, installmentNumber: number | null): Cents {
  const count = Math.max(installments, 1);
  const centsTotal = shares.reduce((sum, share) => {
    if (share.totalValue != null) return sum + fromReais(share.totalValue);
    if (share.fixedValue != null) return sum + fromReais(share.fixedValue);
    if (share.totalFixedValue != null) {
      const total = fromReais(share.totalFixedValue);
      if (count === 1 || total <= fromReais(netValue)) return sum + total;
      const base = Math.floor(total / count);
      const isLast = (installmentNumber ?? 1) >= count;
      return sum + (isLast ? total - base * (count - 1) : base);
    }
    return sum + Math.round((fromReais(netValue) * (share.percentualValue ?? 0)) / 100);
  }, 0);
  return cents(centsTotal);
}

const paymentSchema = z
  .object({
    id: z.string().min(1),
    customer: text,
    value: z.number(),
    billingType: z.string(),
    status: z.string(),
    dueDate: text,
    paymentDate: text,
    clientPaymentDate: text,
    externalReference: text,
    invoiceUrl: text,
    bankSlipUrl: text,
    deleted: z.boolean().nullish(),
    installmentCount: z.number().nullish(),
    installmentNumber: z.number().nullish().catch(null),
    installmentValue: z.number().nullish(),
    // Campos novos nunca derrubam a leitura do pagamento: formato inesperado vira null.
    netValue: z.number().nullish().catch(null),
    split: z.array(splitSchema).nullish().catch(null),
  })
  .transform((raw) => ({
    id: raw.id,
    customerId: raw.customer ?? null,
    valueCents: fromReais(raw.value),
    // Cartão parcelado: uma cobrança só no Asaas, com o total em valueCents e o número de parcelas aqui. installmentValue vem em centavos.
    installmentCount: raw.installmentCount ?? null,
    installmentNumber: raw.installmentNumber ?? null,
    installmentValue: raw.installmentValue == null ? null : fromReais(raw.installmentValue),
    billingType: raw.billingType,
    status: raw.status,
    dueDate: raw.dueDate ?? null,
    paidOn: (raw.paymentDate ?? raw.clientPaymentDate ?? null)?.slice(0, 10) ?? null,
    externalReference: raw.externalReference ?? null,
    invoiceUrl: raw.invoiceUrl ?? null,
    bankSlipUrl: raw.bankSlipUrl ?? null,
    deleted: raw.deleted ?? false,
    // Líquido depois da taxa do Asaas, e quanto o split mandou para outras carteiras. Só o livro da plataforma lê.
    netCents: raw.netValue == null ? null : fromReais(raw.netValue),
    splitCents: raw.split ? splitTotal(raw.split, raw.netValue ?? 0, raw.installmentCount ?? 1, raw.installmentNumber ?? null) : null,
  }));

export type AsaasPayment = z.output<typeof paymentSchema>;

// Cada status do Asaas cai em uma de três etapas. Status novo que o Asaas inventar fica "unknown" e nada muda.
export type PaymentStage = "open" | "paid" | "dead" | "unknown";

const STAGE_BY_STATUS: Record<string, PaymentStage> = {
  PENDING: "open",
  OVERDUE: "open",
  AWAITING_RISK_ANALYSIS: "open",
  RECEIVED: "paid",
  CONFIRMED: "paid",
  RECEIVED_IN_CASH: "paid",
  REFUNDED: "dead",
  REFUND_REQUESTED: "dead",
  REFUND_IN_PROGRESS: "dead",
  CHARGEBACK_REQUESTED: "dead",
  CHARGEBACK_DISPUTE: "dead",
  AWAITING_CHARGEBACK_REVERSAL: "dead",
};

export function stageOf(status: string): PaymentStage {
  return STAGE_BY_STATUS[status] ?? "unknown";
}

const subscriptionSchema = z
  .object({
    id: z.string().min(1),
    customer: text,
    value: z.number(),
    status: z.string(),
    nextDueDate: text,
    description: text,
    externalReference: text,
    deleted: z.boolean().nullish(),
  })
  .transform((raw) => ({
    id: raw.id,
    customerId: raw.customer ?? null,
    valueCents: fromReais(raw.value),
    status: raw.status,
    nextDueDate: raw.nextDueDate ?? null,
    description: raw.description ?? "",
    externalReference: raw.externalReference ?? null,
    deleted: raw.deleted ?? false,
  }));

export type AsaasSubscription = z.output<typeof subscriptionSchema>;

// Assinatura inativa, expirada ou apagada não cobra mais ninguém.
export function subscriptionLive(subscription: Pick<AsaasSubscription, "status" | "deleted">): boolean {
  return !subscription.deleted && subscription.status === "ACTIVE";
}

const subscriptionListSchema = z.object({ data: z.array(subscriptionSchema) });
const paymentListSchema = z.object({ data: z.array(paymentSchema) });
const walletsSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) })) });
const accountSchema = z.object({ name: text, company: text, tradingName: text, walletId: text });
const customerSchema = z.object({ id: z.string().min(1) });
// Canais pagos que o Asaas usa para avisar o pagador. O e-mail é gratuito e fica ligado.
const PAID_CHANNELS = ["smsEnabledForCustomer", "whatsappEnabledForCustomer", "phoneCallEnabledForCustomer"] as const;
const notificationsSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) }).catchall(z.unknown())) });
const anySchema = z.unknown();
const customersSchema = z.object({ data: z.array(customerSchema) });
const pixSchema = z
  .object({ encodedImage: z.string().min(1), payload: z.string().min(1), expirationDate: text })
  .transform((raw) => ({ image: raw.encodedImage, payload: raw.payload, expiresAt: isoFromAsaasDateTime(raw.expirationDate) }));
const identificationSchema = z.object({ identificationField: z.string().min(1) });
const deletedSchema = z.object({ deleted: z.boolean().optional() });

export type PixQr = z.output<typeof pixSchema>;

const newAccountSchema = z.object({ id: z.string().min(1), walletId: z.string().min(1), apiKey: z.string().min(1) });

// Documentos da aprovação cadastral (GET /myAccount/documents). onboardingUrl presente manda o titular
// para o link externo do Asaas; sem ele, o envio é pela API. Link fora do Asaas não vira destino.
const accountDocumentSchema = z
  .object({
    id: z.string().min(1),
    status: text,
    type: text,
    description: text,
    onboardingUrl: text,
  })
  .transform((raw) => ({
    id: raw.id,
    status: raw.status ?? "",
    type: raw.type ?? "",
    description: raw.description ?? "",
    onboardingUrl: raw.onboardingUrl && isAsaasUrl(raw.onboardingUrl) ? raw.onboardingUrl : null,
  }));
export type AsaasAccountDocument = z.output<typeof accountDocumentSchema>;
const accountDocumentsSchema = z.union([
  z.array(accountDocumentSchema),
  z.object({ data: z.array(accountDocumentSchema) }).transform((raw) => raw.data),
]);

// Eventos de situação cadastral da conta (docs.asaas.com/docs/webhook-para-verificar-situacao-da-conta).
export const ACCOUNT_STATUS_EVENTS: readonly string[] = [
  "ACCOUNT_STATUS_BANK_ACCOUNT_INFO_APPROVED",
  "ACCOUNT_STATUS_BANK_ACCOUNT_INFO_AWAITING_APPROVAL",
  "ACCOUNT_STATUS_BANK_ACCOUNT_INFO_PENDING",
  "ACCOUNT_STATUS_BANK_ACCOUNT_INFO_REJECTED",
  "ACCOUNT_STATUS_COMMERCIAL_INFO_APPROVED",
  "ACCOUNT_STATUS_COMMERCIAL_INFO_AWAITING_APPROVAL",
  "ACCOUNT_STATUS_COMMERCIAL_INFO_PENDING",
  "ACCOUNT_STATUS_COMMERCIAL_INFO_REJECTED",
  "ACCOUNT_STATUS_COMMERCIAL_INFO_EXPIRING_SOON",
  "ACCOUNT_STATUS_COMMERCIAL_INFO_EXPIRED",
  "ACCOUNT_STATUS_DOCUMENT_APPROVED",
  "ACCOUNT_STATUS_DOCUMENT_AWAITING_APPROVAL",
  "ACCOUNT_STATUS_DOCUMENT_PENDING",
  "ACCOUNT_STATUS_DOCUMENT_REJECTED",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_AWAITING_APPROVAL",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_PENDING",
  "ACCOUNT_STATUS_GENERAL_APPROVAL_REJECTED",
  "ACCOUNT_STATUS_DISABLE_SCHEDULED",
  "ACCOUNT_STATUS_DISABLE_SCHEDULE_CANCELLED",
  "ACCOUNT_STATUS_DISABLED",
];
const accountStatusSchema = z.object({ general: z.string().nullish() }).transform((raw) => ({ general: raw.general ?? "PENDING" }));
const balanceSchema = z.object({ balance: z.number() }).transform((raw) => ({ balanceCents: fromReais(raw.balance) }));
const transferSchema = z
  .object({ id: z.string().min(1), status: z.string(), value: z.number(), transferFee: z.number().nullish(), failReason: text, externalReference: text })
  .transform((raw) => ({
    id: raw.id,
    status: raw.status,
    valueCents: fromReais(raw.value),
    feeCents: fromReais(raw.transferFee ?? 0),
    failReason: raw.failReason ?? "",
    externalReference: raw.externalReference ?? null,
  }));
export type AsaasTransfer = z.output<typeof transferSchema>;
export type PixKeyType = "CPF" | "CNPJ" | "EMAIL" | "PHONE" | "EVP";

// Regime tributário, só para CNPJ (docs.asaas.com/docs/creating-baas-subaccounts).
export type TaxRegime = "MEI" | "NATIONAL_SIMPLE" | "NORMAL_REGIME" | "UNKNOWN";

// Webhook criado junto com a subconta. email recebe os avisos do webhook (falha de entrega), não o lojista.
export type NewAccountWebhook = {
  name: string;
  url: string;
  email: string;
  sendType: "SEQUENTIALLY" | "NON_SEQUENTIALLY";
  interrupted: boolean;
  enabled: boolean;
  apiVersion: 3;
  authToken: string;
  events: string[];
};

// Permissões da chave criada com a subconta. Sem permissions, a chave nasce com tudo em READ_WRITE;
// com a lista, só o que a plataforma usa em nome da subconta (menor privilégio).
export type AccessTokenConfig = {
  name: string;
  permissions: { name: string; scope: "READ" | "READ_WRITE" }[];
};

// O que o Asaas pede para abrir uma subconta. companyType e taxRegime só valem para CNPJ.
// loginEmail é o e-mail de login da subconta; sem ele, o Asaas usa o email.
export type NewAccount = {
  name: string;
  email: string;
  loginEmail?: string;
  cpfCnpj: string;
  birthDate?: string;
  companyType?: "MEI" | "LIMITED" | "INDIVIDUAL" | "ASSOCIATION";
  taxRegime?: TaxRegime;
  webhooks?: NewAccountWebhook[];
  accessTokenConfig?: AccessTokenConfig;
  mobilePhone: string;
  incomeValueCents: Cents;
  address: string;
  addressNumber: string;
  complement?: string;
  province: string;
  postalCode: string;
};
// Quanto da cobrança vai para a carteira: percentual do valor, valor fixo em reais, ou (parcelado no cartão) o total fixo das parcelas.
export type SplitShare = { walletId: string } & ({ percentualValue: number } | { fixedValue: number } | { totalFixedValue: number });
export type NewPayment = {
  customer: string;
  billingType: "PIX" | "BOLETO" | "CREDIT_CARD" | "UNDEFINED";
  valueCents: Cents;
  // Cartão parcelado: o Asaas recebe installmentCount com o total da compra (totalValue), no lugar de value.
  installmentCount?: number;
  totalValueCents?: Cents;
  dueDate: string;
  description: string;
  externalReference: string;
  split: SplitShare[];
};
export type NewSubscription = { customer: string; valueCents: Cents; nextDueDate: string; description: string; externalReference: string };
// silent desliga SMS, WhatsApp e ligação do Asaas, que são pagos e repetem a régua do app. O e-mail do Asaas continua.
export type NewCustomer = { name: string; cpfCnpj: string; email?: string; phone?: string; silent?: boolean };


// Antecipação de recebíveis (docs.asaas.com/reference/simulate-anticipation e solicitar-antecipacao):
// simular em POST /anticipations/simulate (não disponível no sandbox do Asaas) e solicitar em
// POST /anticipations, com payment (cobrança avulsa/parcela) ou installment (parcelamento inteiro).
// Quando a simulação diz isDocumentationRequired, a solicitação leva os arquivos em documents (multipart).
const anticipationSchema = z
  .object({
    id: text,
    payment: text,
    installment: text,
    status: text,
    totalValue: z.number().nullish().catch(null),
    netValue: z.number().nullish().catch(null),
    fee: z.number().nullish().catch(null),
    isDocumentationRequired: z.boolean().nullish().catch(null),
    denialObservation: text,
  })
  .transform((raw) => ({
    id: raw.id ?? null,
    paymentId: raw.payment ?? null,
    installmentId: raw.installment ?? null,
    status: raw.status ?? null,
    totalCents: raw.totalValue == null ? null : fromReais(raw.totalValue),
    netCents: raw.netValue == null ? null : fromReais(raw.netValue),
    feeCents: raw.fee == null ? null : fromReais(raw.fee),
    isDocumentationRequired: raw.isDocumentationRequired ?? false,
    denialObservation: raw.denialObservation ?? null,
  }));
export type AsaasAnticipation = z.output<typeof anticipationSchema>;
export type AnticipationTarget = { payment: string } | { installment: string };
export type AnticipationDocument = { name: string; type: string; bytes: Uint8Array };

// NFS-e (docs.asaas.com/docs/emitindo-notas-fiscais-de-servico): agendar em POST /invoices com
// payment, installment ou customer, municipalServiceId OU municipalServiceCode e taxes conforme o
// regime; emitir antes da effectiveDate em POST /invoices/{id}/authorize. Agendar não é emitir:
// só o status AUTHORIZED (webhook INVOICE_AUTHORIZED) confirma a nota.
const invoiceTaxesSchema = z
  .object({
    retainIss: z.boolean().nullish(),
    iss: z.number().nullish(),
    cofins: z.number().nullish(),
    csll: z.number().nullish(),
    inss: z.number().nullish(),
    ir: z.number().nullish(),
    pis: z.number().nullish(),
  })
  .catchall(z.unknown());
const invoiceSchema = z
  .object({
    id: z.string().min(1),
    status: z.string(),
    customer: text,
    payment: text,
    installment: text,
    type: text,
    serviceDescription: text,
    observations: text,
    value: z.number().nullish().catch(null),
    deductions: z.number().nullish().catch(null),
    effectiveDate: text,
    number: text,
    validationCode: text,
    pdfUrl: text,
    xmlUrl: text,
    municipalServiceCode: text,
    municipalServiceName: text,
    taxes: invoiceTaxesSchema.nullish().catch(null),
  })
  .transform((raw) => ({
    id: raw.id,
    status: raw.status,
    customerId: raw.customer ?? null,
    paymentId: raw.payment ?? null,
    installmentId: raw.installment ?? null,
    type: raw.type ?? null,
    serviceDescription: raw.serviceDescription ?? "",
    observations: raw.observations ?? "",
    valueCents: raw.value == null ? null : fromReais(raw.value),
    deductionsCents: raw.deductions == null ? null : fromReais(raw.deductions),
    effectiveDate: raw.effectiveDate ?? null,
    number: raw.number ?? null,
    validationCode: raw.validationCode ?? null,
    pdfUrl: raw.pdfUrl ?? null,
    xmlUrl: raw.xmlUrl ?? null,
    municipalServiceCode: raw.municipalServiceCode ?? null,
    municipalServiceName: raw.municipalServiceName ?? null,
    taxes: raw.taxes ?? null,
  }));
export type AsaasInvoice = z.output<typeof invoiceSchema>;
export type InvoiceTaxes = {
  retainIss: boolean;
  iss?: number;
  cofins?: number;
  csll?: number;
  inss?: number;
  ir?: number;
  pis?: number;
};
export type NewInvoice = {
  payment?: string;
  installment?: string;
  customer?: string;
  serviceDescription: string;
  observations?: string;
  valueCents: Cents;
  deductionsCents?: Cents;
  effectiveDate: string;
  municipalServiceId?: string | number;
  municipalServiceCode?: string;
  municipalServiceName?: string;
  taxes: InvoiceTaxes;
};

// Antecipação e NFS-e nascem desligadas: só ligam com configuração explícita, para nenhuma
// chamada nova movimentar dinheiro ou emitir nota antes da validação externa (BaaS, fiscal).
export type AsaasFeatures = { anticipation?: boolean; invoice?: boolean };

export function asaasFeaturesFromEnv(env: Record<string, string | undefined> = process.env): AsaasFeatures {
  return {
    anticipation: env.ASAAS_ANTICIPATION_ENABLED === "true",
    invoice: env.ASAAS_INVOICE_ENABLED === "true",
  };
}

export type AsaasDeps = {
  apiKey: string;
  environment: AsaasEnvironment;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  features?: AsaasFeatures;
};

const TIMEOUT_MS = 20_000;
const RETRY_BACKOFF_MS = 400;

type Call = { method: "GET" | "POST" | "PUT" | "DELETE"; path: string; query?: Record<string, string>; body?: unknown };

export function createAsaasClient(deps: AsaasDeps) {
  const key = deps.apiKey.trim();
  const base = ASAAS_BASE_URL[deps.environment];
  const send = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;

  // Qualquer trecho que lembre uma chave sai antes de a mensagem ir a qualquer lugar.
  function clean(value: string): string {
    let result = value;
    if (key.length >= 6) result = result.split(key).join("***");
    return result.replace(/\$?aact_[\w=-]+/g, "***").replace(/\s+/g, " ").trim().slice(0, 240);
  }

  function failure(status: number, bodyText: string): AsaasError {
    let detail = "";
    let code = "";
    try {
      const parsed: unknown = JSON.parse(bodyText);
      const errors = (parsed as { errors?: unknown }).errors;
      if (Array.isArray(errors)) {
        code = String((errors[0] as { code?: unknown } | undefined)?.code ?? "");
        detail = errors
          .map((entry) => String((entry as { description?: unknown }).description ?? ""))
          .filter(Boolean)
          .join("; ");
      }
    } catch {
      detail = "";
    }
    if (status === 401 || status === 403) return new AsaasError("auth", ACCESS_MESSAGES[code] ?? FIXED_MESSAGES.auth, status, code);
    if (status === 404) return new AsaasError("notfound", FIXED_MESSAGES.notfound, status);
    if (status === 429) return new AsaasError("ratelimit", FIXED_MESSAGES.ratelimit, status);
    if (status >= 500) return new AsaasError("server", FIXED_MESSAGES.server, status);
    return new AsaasError("rejected", clean(detail) || "O Asaas recusou o pedido.", status);
  }

  async function once(call: Call): Promise<unknown> {
    const url = new URL(`${base}${call.path}`);
    for (const [name, value] of Object.entries(call.query ?? {})) url.searchParams.set(name, value);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const form = typeof FormData !== "undefined" && call.body instanceof FormData;
      const response = await send(url, {
        method: call.method,
        headers: { access_token: key, ...(form ? {} : { "content-type": "application/json" }), "user-agent": "RecebeFacil" },
        body: call.body === undefined ? undefined : form ? (call.body as FormData) : JSON.stringify(call.body),
        signal: controller.signal,
      });
      const bodyText = await response.text();
      if (!response.ok) throw failure(response.status, bodyText);
      if (!bodyText.trim()) return {};
      try {
        return JSON.parse(bodyText);
      } catch {
        throw new AsaasError("response", FIXED_MESSAGES.response, response.status);
      }
    } catch (error) {
      if (error instanceof AsaasError) throw error;
      throw controller.signal.aborted ? new AsaasError("timeout", FIXED_MESSAGES.timeout) : new AsaasError("network", FIXED_MESSAGES.network);
    } finally {
      clearTimeout(timer);
    }
  }

  // Só leitura repete: refazer um POST poderia cobrar duas vezes.
  async function request<T>(call: Call, schema: z.ZodType<T>): Promise<T> {
    if (!key) throw new AsaasError("config", FIXED_MESSAGES.config);
    const attempts = call.method === "GET" ? 2 : 1;
    let raw: unknown;
    for (let attempt = 1; ; attempt += 1) {
      try {
        raw = await once(call);
        break;
      } catch (error) {
        const retryable = error instanceof AsaasError && (error.kind === "network" || error.kind === "timeout" || error.kind === "server");
        if (attempt >= attempts || !retryable) throw error;
        await sleep(RETRY_BACKOFF_MS);
      }
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new AsaasError("response", FIXED_MESSAGES.response);
    return parsed.data;
  }

  // Idempotente: só manda o lote quando algum canal pago ainda está ligado. Uma falha aqui não impede a cobrança.
  async function muteCustomer(customer: string): Promise<void> {
    try {
      const { data } = await request({ method: "GET", path: `/customers/${encodeURIComponent(customer)}/notifications` }, notificationsSchema);
      const notifications = data
        .map((notification) => {
          const off = PAID_CHANNELS.filter((channel) => notification[channel] === true);
          return off.length ? { id: notification.id, ...Object.fromEntries(off.map((channel) => [channel, false])) } : null;
        })
        .filter((item) => item !== null);
      if (notifications.length) await request({ method: "PUT", path: "/notifications/batch", body: { customer, notifications } }, anySchema);
    } catch (error) {
      console.error("asaas: não foi possível desligar SMS e WhatsApp do cliente", customer, error);
    }
  }

  function requireFeature(feature: keyof AsaasFeatures, message: string): void {
    if (!deps.features?.[feature]) throw new AsaasError("config", message);
  }

  function anticipationBody(target: AnticipationTarget): Record<string, string> {
    const id = "payment" in target ? target.payment : target.installment;
    if (!id?.trim()) throw new AsaasError("rejected", "Informe a cobrança ou o parcelamento a antecipar.");
    return "payment" in target ? { payment: target.payment } : { installment: target.installment };
  }

  const paymentPath = (id: string) => `/payments/${encodeURIComponent(id)}`;
  const subscriptionPath = (id: string) => `/subscriptions/${encodeURIComponent(id)}`;

  return {
    async getMyAccount(): Promise<{ name: string; walletId: string | null }> {
      const account = await request({ method: "GET", path: "/myAccount" }, accountSchema);
      return { name: account.name || account.company || account.tradingName || "", walletId: account.walletId || null };
    },

    createAccount(input: NewAccount): Promise<z.output<typeof newAccountSchema>> {
      const { incomeValueCents, ...rest } = input;
      return request({ method: "POST", path: "/accounts", body: { ...rest, incomeValue: toReais(incomeValueCents) } }, newAccountSchema);
    },

    getAccountStatus(): Promise<{ general: string }> {
      return request({ method: "GET", path: "/myAccount/status" }, accountStatusSchema);
    },

    // Documentos pendentes da conta autenticada, com onboardingUrl quando o envio é pelo link externo.
    // O Asaas pede esperar ao menos 15s depois de criar a subconta antes de consultar.
    getAccountDocuments(): Promise<AsaasAccountDocument[]> {
      return request({ method: "GET", path: "/myAccount/documents" }, accountDocumentsSchema);
    },

    getBalance(): Promise<{ balanceCents: Cents }> {
      return request({ method: "GET", path: "/finance/balance" }, balanceSchema);
    },

    createTransfer(input: { valueCents: Cents; pixKey: string; pixKeyType: PixKeyType; description: string; externalReference: string }): Promise<AsaasTransfer> {
      return request(
        {
          method: "POST",
          path: "/transfers",
          body: {
            value: toReais(input.valueCents),
            operationType: "PIX",
            pixAddressKey: input.pixKey,
            pixAddressKeyType: input.pixKeyType,
            description: input.description.slice(0, 140),
            externalReference: input.externalReference,
          },
        },
        transferSchema,
      );
    },

    getTransfer(id: string): Promise<AsaasTransfer> {
      return request({ method: "GET", path: `/transfers/${encodeURIComponent(id)}` }, transferSchema);
    },

    async getWallets(): Promise<{ id: string }[]> {
      return (await request({ method: "GET", path: "/wallets/" }, walletsSchema)).data;
    },

    async findOrCreateCustomer(input: NewCustomer): Promise<string> {
      const found = await request({ method: "GET", path: "/customers", query: { cpfCnpj: input.cpfCnpj, limit: "1" } }, customersSchema);
      const existing = found.data[0];
      const id = existing
        ? existing.id
        : (
            await request(
              {
                method: "POST",
                path: "/customers",
                body: { name: input.name.slice(0, 100), cpfCnpj: input.cpfCnpj, ...(input.email ? { email: input.email } : {}), ...(input.phone ? { mobilePhone: input.phone } : {}) },
              },
              customerSchema,
            )
          ).id;
      if (input.silent) await muteCustomer(id);
      return id;
    },

    createPayment(input: NewPayment): Promise<AsaasPayment> {
      return request(
        {
          method: "POST",
          path: "/payments",
          body: {
            customer: input.customer,
            billingType: input.billingType,
            ...(input.installmentCount && input.installmentCount > 1
              ? { installmentCount: input.installmentCount, totalValue: toReais(input.totalValueCents ?? input.valueCents) }
              : { value: toReais(input.valueCents) }),
            dueDate: input.dueDate,
            description: input.description.slice(0, 500),
            externalReference: input.externalReference,
            ...(input.split.length > 0 ? { split: input.split } : {}),
          },
        },
        paymentSchema,
      );
    },

    // Depois de pagar na fatura, o Asaas devolve o cliente para successUrl. A URL precisa ser do domínio cadastrado na conta.
    setReturnUrl(id: string, successUrl: string): Promise<AsaasPayment> {
      return request({ method: "PUT", path: paymentPath(id), body: { callback: { successUrl, autoRedirect: true } } }, paymentSchema);
    },

    getPayment(id: string): Promise<AsaasPayment> {
      return request({ method: "GET", path: paymentPath(id) }, paymentSchema);
    },

    getPixQrCode(id: string): Promise<PixQr> {
      return request({ method: "GET", path: `${paymentPath(id)}/pixQrCode` }, pixSchema);
    },

    async getIdentificationField(id: string): Promise<string> {
      return (await request({ method: "GET", path: `${paymentPath(id)}/identificationField` }, identificationSchema)).identificationField;
    },

    receiveInCash(id: string, valueCents: Cents, date: string): Promise<AsaasPayment> {
      return request({ method: "POST", path: `${paymentPath(id)}/receiveInCash`, body: { paymentDate: date, value: toReais(valueCents), notifyCustomer: false } }, paymentSchema);
    },

    undoReceivedInCash(id: string): Promise<AsaasPayment> {
      return request({ method: "POST", path: `${paymentPath(id)}/undoReceivedInCash` }, paymentSchema);
    },

    // Reembolso da cobrança, total ou parcial com valueCents (sandbox valida o fluxo;
    // produção é dinheiro real). Sem valor, o Asaas reembolsa o total recebido.
    refundPayment(id: string, description = "", valueCents?: Cents): Promise<AsaasPayment> {
      return request(
        {
          method: "POST",
          path: `${paymentPath(id)}/refund`,
          body: {
            ...(description ? { description: description.slice(0, 500) } : {}),
            ...(valueCents != null ? { value: toReais(valueCents) } : {}),
          },
        },
        paymentSchema,
      );
    },

    async deletePayment(id: string): Promise<void> {
      await request({ method: "DELETE", path: paymentPath(id) }, deletedSchema);
    },

    // O pagador escolhe Pix, boleto ou cartão na fatura do Asaas, por isso o tipo fica em UNDEFINED.
    createSubscription(input: NewSubscription): Promise<AsaasSubscription> {
      return request(
        {
          method: "POST",
          path: "/subscriptions",
          body: {
            customer: input.customer,
            billingType: "UNDEFINED",
            value: toReais(input.valueCents),
            nextDueDate: input.nextDueDate,
            cycle: "MONTHLY",
            description: input.description.slice(0, 500),
            externalReference: input.externalReference,
          },
        },
        subscriptionSchema,
      );
    },

    // updatePendingPayments leva o novo valor também para a fatura que ainda não foi paga.
    updateSubscription(id: string, input: { valueCents: Cents; description: string }): Promise<AsaasSubscription> {
      return request(
        { method: "POST", path: subscriptionPath(id), body: { value: toReais(input.valueCents), description: input.description.slice(0, 500), updatePendingPayments: true } },
        subscriptionSchema,
      );
    },

    getSubscription(id: string): Promise<AsaasSubscription> {
      return request({ method: "GET", path: subscriptionPath(id) }, subscriptionSchema);
    },

    async deleteSubscription(id: string): Promise<void> {
      await request({ method: "DELETE", path: subscriptionPath(id) }, deletedSchema);
    },

    async listSubscriptionPayments(id: string): Promise<AsaasPayment[]> {
      return (await request({ method: "GET", path: `${subscriptionPath(id)}/payments`, query: { limit: "100" } }, paymentListSchema)).data;
    },

    async findSubscriptions(externalReference: string): Promise<AsaasSubscription[]> {
      const found = await request({ method: "GET", path: "/subscriptions", query: { externalReference, limit: "20" } }, subscriptionListSchema);
      // Se o Asaas ignorar o filtro, o que não é desta referência não entra.
      return found.data.filter((subscription) => subscription.externalReference === externalReference);
    },

    // Simulação não cria antecipação; no sandbox do Asaas ela não está disponível.
    async simulateAnticipation(target: AnticipationTarget): Promise<AsaasAnticipation> {
      requireFeature("anticipation", "A antecipação ainda não está ligada nesta configuração.");
      return request({ method: "POST", path: "/anticipations/simulate", body: anticipationBody(target) }, anticipationSchema);
    },

    // Solicitar antecipa de verdade (dinheiro real em produção): só com a configuração ligada
    // e, quando a simulação exigir, com os documentos (nota/contrato) em multipart.
    async requestAnticipation(target: AnticipationTarget, documents: AnticipationDocument[] = []): Promise<AsaasAnticipation> {
      requireFeature("anticipation", "A antecipação ainda não está ligada nesta configuração.");
      if (!documents.length) return request({ method: "POST", path: "/anticipations", body: anticipationBody(target) }, anticipationSchema);
      const form = new FormData();
      for (const [name, value] of Object.entries(anticipationBody(target))) form.set(name, value);
      for (const document of documents) form.append("documents", new Blob([document.bytes as BlobPart], { type: document.type }), document.name);
      return request({ method: "POST", path: "/anticipations", body: form }, anticipationSchema);
    },

    async getAnticipation(id: string): Promise<AsaasAnticipation> {
      requireFeature("anticipation", "A antecipação ainda não está ligada nesta configuração.");
      return request({ method: "GET", path: `/anticipations/${encodeURIComponent(id)}` }, anticipationSchema);
    },

    // Agenda a NFS-e na conta da chave (subconta do lojista ou conta da plataforma, conforme quem chama).
    async scheduleInvoice(input: NewInvoice): Promise<AsaasInvoice> {
      requireFeature("invoice", "A emissão de nota fiscal ainda não está ligada nesta configuração.");
      if (!input.payment && !input.installment && !input.customer) {
        throw new AsaasError("rejected", "A nota fiscal precisa de uma cobrança, um parcelamento ou um cliente.");
      }
      if ((input.municipalServiceId == null) === !input.municipalServiceCode) {
        throw new AsaasError("rejected", "Informe o serviço municipal por municipalServiceId ou por municipalServiceCode, um dos dois.");
      }
      return request(
        {
          method: "POST",
          path: "/invoices",
          body: {
            ...(input.payment ? { payment: input.payment } : {}),
            ...(input.installment ? { installment: input.installment } : {}),
            ...(input.customer ? { customer: input.customer } : {}),
            serviceDescription: input.serviceDescription.slice(0, 2000),
            ...(input.observations ? { observations: input.observations.slice(0, 2000) } : {}),
            value: toReais(input.valueCents),
            deductions: toReais(input.deductionsCents ?? cents(0)),
            effectiveDate: input.effectiveDate,
            ...(input.municipalServiceId != null ? { municipalServiceId: input.municipalServiceId } : { municipalServiceCode: input.municipalServiceCode }),
            ...(input.municipalServiceName ? { municipalServiceName: input.municipalServiceName } : {}),
            taxes: input.taxes,
          },
        },
        invoiceSchema,
      );
    },

    // Antecipa a emissão de nota já agendada; a resposta não confirma autorização da prefeitura.
    async authorizeInvoice(id: string): Promise<AsaasInvoice> {
      requireFeature("invoice", "A emissão de nota fiscal ainda não está ligada nesta configuração.");
      return request({ method: "POST", path: `/invoices/${encodeURIComponent(id)}/authorize`, body: {} }, invoiceSchema);
    },

    async getInvoice(id: string): Promise<AsaasInvoice> {
      requireFeature("invoice", "A emissão de nota fiscal ainda não está ligada nesta configuração.");
      return request({ method: "GET", path: `/invoices/${encodeURIComponent(id)}` }, invoiceSchema);
    },
  };
}

export type AsaasClient = ReturnType<typeof createAsaasClient>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// O Asaas recusa e-mail e telefone mal formados: o que não serve fica de fora em vez de derrubar o cadastro.
export function customerContact(email: string, phone: string): { email?: string; phone?: string } {
  const digits = phone.replace(/\D/g, "");
  return { ...(EMAIL.test(email) ? { email } : {}), ...(digits.length === 10 || digits.length === 11 ? { phone: digits } : {}) };
}

// Conta e carteira de uma chave. A carteira decide para onde o split manda o dinheiro, então ela é obrigatória.
export async function accountOf(client: AsaasClient): Promise<{ name: string; walletId: string }> {
  const wallets = await client.getWallets();
  let name = "";
  let walletId = wallets[0]?.id ?? "";
  try {
    const account = await client.getMyAccount();
    name = account.name;
    walletId = walletId || account.walletId || "";
  } catch (error) {
    if (!(error instanceof AsaasError) || error.kind !== "notfound") throw error;
  }
  if (!walletId) throw new AsaasError("response", "Não foi possível descobrir a carteira desta conta Asaas.");
  return { name, walletId };
}

// Só links do próprio Asaas servem de destino para o pagador: a resposta é validada antes de virar redirecionamento.
export function isAsaasUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "asaas.com" || url.hostname.endsWith(".asaas.com"));
  } catch {
    return false;
  }
}
