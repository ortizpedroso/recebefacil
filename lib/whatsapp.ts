import { createHmac } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { decryptSecret, safeEqual, SecretUnreadableError } from "./crypto";
import type { DB } from "./db";
import { loadPlatformSettings, type PlatformSettingsRow } from "./platform-settings";
import { reminderLog } from "./schema";

export const GRAPH_VERSION = "v21.0";
// Template pré-aprovado pela Meta, com um único parâmetro de corpo ({{1}}) que recebe o texto do lembrete.
export const TEMPLATE_NAME = "lembrete_cobranca";
export const TEMPLATE_LANGUAGE = "pt_BR";
export const NOT_CONFIGURED = "WhatsApp não configurado";
export const MAX_ATTEMPTS = 3;
export const MAX_WEBHOOK_BYTES = 512 * 1024;
const SEND_TIMEOUT_MS = 15_000;

export type SendResult = { ok: true; messageId: string } | { ok: false; error: string };

const digitsOf = (value: string) => value.replace(/\D/g, "");

// WhatsApp válido tem de 10 a 13 dígitos (DDD + número, com ou sem o DDI 55).
export function validWhatsApp(raw: string): boolean {
  const length = digitsOf(raw).length;
  return length >= 10 && length <= 13;
}

// Formato da Meta: só dígitos, com o DDI 55. DDD 55 (RS) também começa com 55, então só passa de 11 dígitos quem já traz o DDI.
export function whatsAppNumber(raw: string): string {
  const digits = digitsOf(raw);
  return digits.length > 11 && digits.startsWith("55") ? digits : `55${digits}`;
}

function secretOf(enc: string): string | null {
  if (!enc) return null;
  try {
    return decryptSecret(enc);
  } catch (error) {
    if (error instanceof SecretUnreadableError) return null;
    throw error;
  }
}

function errorText(value: unknown): string {
  return String(value).slice(0, 300);
}

export type WhatsAppCredentials = { token: string; phoneNumberId: string };

// Credenciais do número único da plataforma, ou null se faltar alguma. O token só é decifrado aqui, na hora de enviar.
export async function platformCredentials(db: DB): Promise<WhatsAppCredentials | null> {
  const settings = await loadPlatformSettings(db);
  const token = secretOf(settings.whatsappAccessTokenEnc);
  return token && settings.whatsappPhoneNumberId ? { token, phoneNumberId: settings.whatsappPhoneNumberId } : null;
}

// Nunca lança. Sem token ou phone_number_id não há chamada de rede.
export async function sendWhatsApp(db: DB, message: { to: string; body: string }, deps: { fetch: typeof fetch }): Promise<SendResult> {
  const credentials = await platformCredentials(db);
  if (!credentials) return { ok: false, error: NOT_CONFIGURED };
  return sendWhatsAppWith(credentials, message, deps);
}

// Envia o template do lembrete pelo número informado: o da plataforma ou o do próprio lojista. Nunca lança.
export async function sendWhatsAppWith({ token, phoneNumberId }: WhatsAppCredentials, message: { to: string; body: string }, deps: { fetch: typeof fetch }): Promise<SendResult> {
  try {
    const response = await deps.fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: whatsAppNumber(message.to),
        type: "template",
        template: {
          name: TEMPLATE_NAME,
          language: { code: TEMPLATE_LANGUAGE },
          components: [{ type: "body", parameters: [{ type: "text", text: message.body }] }],
        },
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => null)) as { messages?: { id?: unknown }[]; error?: { message?: unknown } } | null;
    if (!response.ok) return { ok: false, error: errorText(payload?.error?.message ?? `HTTP ${response.status}`) };
    const id = payload?.messages?.[0]?.id;
    if (typeof id !== "string" || !id) return { ok: false, error: "Resposta da Meta sem o id da mensagem." };
    return { ok: true, messageId: id };
  } catch (error) {
    return { ok: false, error: errorText(error instanceof Error ? error.message : error) };
  }
}

// Verificação do webhook (GET): a Meta manda hub.mode, hub.verify_token e hub.challenge e espera o desafio de volta.
export async function verifyWhatsAppWebhook(request: Request, deps: { db: DB }): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const settings = await loadPlatformSettings(deps.db);
  const expected = secretOf(settings.whatsappVerifyTokenEnc);
  const challenge = params.get("hub.challenge");
  if (params.get("hub.mode") === "subscribe" && expected && challenge !== null && safeEqual(params.get("hub.verify_token") ?? "", expected)) {
    return new Response(challenge, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return new Response("Forbidden", { status: 403 });
}

export function signatureMatches(settings: PlatformSettingsRow, rawBody: string, header: string | null): boolean {
  const appSecret = secretOf(settings.whatsappAppSecretEnc);
  if (!appSecret) return false;
  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
  return safeEqual(header ?? "", expected);
}

type MetaStatus = { id?: unknown; status?: unknown; errors?: { title?: unknown; message?: unknown }[] };

function statusesOf(body: unknown): MetaStatus[] {
  const entries = (body as { entry?: unknown } | null)?.entry;
  if (!Array.isArray(entries)) return [];
  const found: MetaStatus[] = [];
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown } | null)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const statuses = (change as { value?: { statuses?: unknown } } | null)?.value?.statuses;
      if (Array.isArray(statuses)) found.push(...(statuses as MetaStatus[]));
    }
  }
  return found;
}

// Atualiza o lembrete pelo id da mensagem. O status só avança (enviado, entregue, lido); id desconhecido é ignorado.
async function applyStatus(db: DB, status: MetaStatus, now: Date) {
  if (typeof status.id !== "string" || typeof status.status !== "string") return;
  const at = now.toISOString();
  const target = eq(reminderLog.messageId, status.id);
  if (status.status === "delivered") {
    await db.update(reminderLog).set({ status: "entregue", updatedAt: at }).where(and(target, ne(reminderLog.status, "lido")));
  } else if (status.status === "read") {
    await db.update(reminderLog).set({ status: "lido", updatedAt: at }).where(target);
  } else if (status.status === "failed") {
    const first = status.errors?.[0];
    const reason = errorText(first?.message ?? first?.title ?? "A Meta não entregou a mensagem.");
    // Reentra no retry enquanto houver tentativa; sem tentativa, fica falhou.
    await db
      .update(reminderLog)
      .set({ status: sql`case when ${reminderLog.attempts} >= ${MAX_ATTEMPTS} then 'falhou' else 'pendente' end`, error: reason, updatedAt: at })
      .where(and(target, inArray(reminderLog.status, ["enviado"])));
  }
}

// Webhook de status da Meta (POST). Com o segredo do app configurado, exige X-Hub-Signature-256 válido sobre o corpo cru.
export async function handleWhatsAppWebhook(request: Request, deps: { db: DB; now: Date }): Promise<Response> {
  const raw = await request.text();
  if (raw.length > MAX_WEBHOOK_BYTES) return Response.json({ error: "Corpo grande demais." }, { status: 413 });
  const settings = await loadPlatformSettings(deps.db);
  const appSecret = settings.whatsappAppSecretEnc;
  if (process.env.NODE_ENV === "production" && !appSecret) {
    return Response.json({ error: "Webhook não configurado." }, { status: 401 });
  }
  if (appSecret && !signatureMatches(settings, raw, request.headers.get("x-hub-signature-256"))) {
    return Response.json({ error: "Assinatura inválida." }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Corpo inválido." }, { status: 400 });
  }
  for (const status of statusesOf(body)) await applyStatus(deps.db, status, deps.now);
  // A Meta reenvia o webhook se a resposta não for 200, mesmo para mensagem que não conhecemos.
  return Response.json({ ok: true });
}
