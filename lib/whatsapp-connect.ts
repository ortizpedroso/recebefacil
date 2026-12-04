import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret, SecretUnreadableError } from "./crypto";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { loadPlatformSettings } from "./platform-settings";
import { platformSettings, whatsappAccounts, type TemplateStatus } from "./schema";
import { GRAPH_VERSION, TEMPLATE_LANGUAGE, TEMPLATE_NAME, type WhatsAppCredentials } from "./whatsapp";

const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const TIMEOUT_MS = 15_000;

export type ConnectDeps = { fetch: typeof fetch; now?: Date };
export type SignupConfig = { appId: string; configId: string; graphVersion: string };
export type WhatsAppAccountView = { connected: false } | { connected: true; displayPhone: string; templateStatus: TemplateStatus; connectedAt: string };

// O botão "Conectar meu WhatsApp" só aparece com o app da Meta configurado pela plataforma.
export async function signupConfig(db: DB): Promise<SignupConfig | null> {
  const row = await loadPlatformSettings(db);
  return row.metaAppId && row.metaConfigId && row.whatsappAppSecretEnc ? { appId: row.metaAppId, configId: row.metaConfigId, graphVersion: GRAPH_VERSION } : null;
}

export async function saveSignupSettings(db: DB, input: { appId: string; configId: string; appSecret: string }, updatedBy: string, now: Date = new Date()): Promise<void> {
  const appId = input.appId.trim();
  const configId = input.configId.trim();
  const appSecret = input.appSecret.trim();
  if (!/^\d{5,30}$/.test(appId)) throw new DomainError("O ID do app da Meta tem só dígitos.");
  if (!/^\d{5,30}$/.test(configId)) throw new DomainError("O ID da configuração do cadastro incorporado tem só dígitos.");
  const current = await loadPlatformSettings(db);
  if (!appSecret && !current.whatsappAppSecretEnc) throw new DomainError("Informe a chave secreta do app da Meta.");
  await db
    .update(platformSettings)
    .set({ metaAppId: appId, metaConfigId: configId, ...(appSecret ? { whatsappAppSecretEnc: encryptSecret(appSecret) } : {}), updatedAt: now.toISOString(), updatedBy })
    .where(eq(platformSettings.id, "default"));
}

type GraphReply = { ok: boolean; status: number; body: Record<string, unknown> | null };

async function graph(deps: ConnectDeps, path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<GraphReply> {
  const response = await deps.fetch(`${GRAPH}${path}`, {
    method: init.method ?? "GET",
    headers: { ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { ok: response.ok, status: response.status, body };
}

const graphError = (reply: GraphReply) => String((reply.body?.error as { message?: unknown } | undefined)?.message ?? `HTTP ${reply.status}`).slice(0, 200);

// Sem variável no começo nem no fim do corpo: a Meta recusa template assim.
export const TEMPLATE_BODY = "Lembrete de pagamento\n\n{{1}}\n\nMensagem automática do sistema de cobrança.";

const TEMPLATE_STATUS: Record<string, TemplateStatus> = { APPROVED: "aprovado", REJECTED: "recusado", DISABLED: "recusado", PAUSED: "recusado" };

export type SignupResult = { code: string; wabaId: string; phoneNumberId: string; coexistence: boolean };

// Depois do cadastro incorporado: troca o código pelo token da empresa, assina os webhooks, registra o número
// (o número que já usa o app WhatsApp Business, em coexistência, já está registrado) e pede o template do lembrete.
export async function connectWhatsApp(db: DB, organizationId: string, input: SignupResult, deps: ConnectDeps): Promise<void> {
  if (!/^\d{5,30}$/.test(input.wabaId) || !/^\d{5,30}$/.test(input.phoneNumberId) || !input.code) throw new DomainError("A Meta não devolveu os dados do número. Tente conectar de novo.");
  const settings = await loadPlatformSettings(db);
  let appSecret: string;
  try {
    appSecret = decryptSecret(settings.whatsappAppSecretEnc);
  } catch (error) {
    if (error instanceof SecretUnreadableError) throw new DomainError("A conexão com a Meta não está configurada na plataforma.");
    throw error;
  }
  if (!settings.metaAppId) throw new DomainError("A conexão com a Meta não está configurada na plataforma.");

  const exchange = await graph(deps, `/oauth/access_token?${new URLSearchParams({ client_id: settings.metaAppId, client_secret: appSecret, code: input.code })}`);
  const token = typeof exchange.body?.access_token === "string" ? exchange.body.access_token : "";
  if (!exchange.ok || !token) throw new DomainError(`A Meta não confirmou a conexão: ${graphError(exchange)}`);

  const subscribed = await graph(deps, `/${input.wabaId}/subscribed_apps`, { method: "POST", token });
  if (!subscribed.ok) throw new DomainError(`Não deu para receber os avisos de entrega deste número: ${graphError(subscribed)}`);
  if (!input.coexistence) {
    const registered = await graph(deps, `/${input.phoneNumberId}/register`, { method: "POST", token, body: { messaging_product: "whatsapp", pin: String(randomInt(100000, 1000000)) } });
    if (!registered.ok) throw new DomainError(`A Meta não registrou o número: ${graphError(registered)}`);
  }
  const phone = await graph(deps, `/${input.phoneNumberId}?fields=display_phone_number`, { token });
  const displayPhone = typeof phone.body?.display_phone_number === "string" ? phone.body.display_phone_number : "";

  const template = await graph(deps, `/${input.wabaId}/message_templates`, {
    method: "POST",
    token,
    body: { name: TEMPLATE_NAME, language: TEMPLATE_LANGUAGE, category: "UTILITY", components: [{ type: "BODY", text: TEMPLATE_BODY, example: { body_text: [["Olá, Carla! Seu pagamento de R$ 180,00 vence em 10/12/2026."]] } }] },
  });
  const templateStatus = TEMPLATE_STATUS[String(template.body?.status ?? "")] ?? "pendente";

  const at = (deps.now ?? new Date()).toISOString();
  const row = { wabaId: input.wabaId, phoneNumberId: input.phoneNumberId, displayPhone, accessTokenEnc: encryptSecret(token), templateStatus, updatedAt: at };
  await db
    .insert(whatsappAccounts)
    .values({ organizationId, connectedAt: at, ...row })
    .onConflictDoUpdate({ target: whatsappAccounts.organizationId, set: row });
}

export async function disconnectWhatsApp(db: DB, organizationId: string): Promise<void> {
  await db.delete(whatsappAccounts).where(eq(whatsappAccounts.organizationId, organizationId));
}

export async function whatsAppAccountView(db: DB, organizationId: string): Promise<WhatsAppAccountView> {
  const [row] = await db.select().from(whatsappAccounts).where(eq(whatsappAccounts.organizationId, organizationId));
  return row ? { connected: true, displayPhone: row.displayPhone, templateStatus: row.templateStatus, connectedAt: row.connectedAt } : { connected: false };
}

// O número do lojista só envia depois que a Meta aprova o template. Enquanto não aprova, a rotina pergunta de novo
// a cada passagem. Nunca lança: sem número pronto, o lembrete segue pelo caminho de antes.
export async function storeCredentials(db: DB, organizationId: string, deps: ConnectDeps): Promise<WhatsAppCredentials | null> {
  const [row] = await db.select().from(whatsappAccounts).where(eq(whatsappAccounts.organizationId, organizationId));
  if (!row) return null;
  let token: string;
  try {
    token = decryptSecret(row.accessTokenEnc);
  } catch {
    return null;
  }
  let status = row.templateStatus;
  if (status === "pendente") {
    try {
      const reply = await graph(deps, `/${row.wabaId}/message_templates?${new URLSearchParams({ name: TEMPLATE_NAME, fields: "name,status,language" })}`, { token });
      const found = Array.isArray(reply.body?.data) ? (reply.body.data as { name?: string; language?: string; status?: string }[]).find((item) => item.name === TEMPLATE_NAME && item.language === TEMPLATE_LANGUAGE) : undefined;
      status = TEMPLATE_STATUS[found?.status ?? ""] ?? "pendente";
      if (status !== row.templateStatus) await db.update(whatsappAccounts).set({ templateStatus: status, updatedAt: (deps.now ?? new Date()).toISOString() }).where(eq(whatsappAccounts.organizationId, organizationId));
    } catch {
      return null;
    }
  }
  return status === "aprovado" ? { token, phoneNumberId: row.phoneNumberId } : null;
}
