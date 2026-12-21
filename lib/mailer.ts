import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { z } from "zod";
import { decryptSecret, encryptSecret, SecretUnreadableError } from "./crypto";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { loadPlatformSettings, type PlatformSettingsRow } from "./platform-settings";
import { platformSettings } from "./schema";

export type Email = { to: string; subject: string; text: string; html?: string; replyTo?: string };
export type MailTransport = { sendMail(message: { from: string; to: string; subject: string; text: string; html?: string; replyTo?: string }): Promise<unknown> };
export type SmtpConfig = { host: string; port: number; user: string; password: string; fromName: string; source: "ambiente" | "plataforma" };
export type MailDeps = {
  transport?: (config: SmtpConfig, password: string) => MailTransport;
  env?: Record<string, string | undefined>;
};

export const EMAIL_NOT_CONFIGURED = "O envio de e-mail não está configurado. Preencha os dados em Plataforma, E-mail ou as variáveis SMTP do ambiente.";
export const EMAIL_ENV_INCOMPLETE = "A configuração SMTP do ambiente está incompleta ou inválida. Confira SMTP_HOST, SMTP_PORT, SMTP_USER e SMTP_PASSWORD.";

export type EmailView = { configured: boolean; host: string; port: number; user: string; fromName: string; password: boolean };

export function emailView(row: PlatformSettingsRow): EmailView {
  return {
    configured: Boolean(row.smtpHost && row.smtpUser && row.smtpPasswordEnc),
    host: row.smtpHost,
    port: row.smtpPort,
    user: row.smtpUser,
    fromName: row.smtpFromName,
    password: Boolean(row.smtpPasswordEnc),
  };
}

const envSchema = z.object({
  host: z.string().trim().min(3).max(200).regex(/^[a-z0-9.-]+$/i),
  port: z.coerce.number().int().refine((value) => value === 465 || value === 587),
  user: z.string().trim().email(),
  password: z.string().min(1).max(300),
  fromName: z.string().trim().max(80).default(""),
});

// SMTP próprio, autenticado: ambiente completo tem precedência (deploy/VPS);
// sem ambiente, vale a configuração cifrada da tela Plataforma. Ambiente
// parcial não cai em silêncio para outra caixa: falha com motivo claro, sem
// expor nenhum valor. Nenhuma credencial mora no código.
export function smtpConfig(row: PlatformSettingsRow, env: Record<string, string | undefined> = process.env): SmtpConfig | null {
  const raw = {
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    user: env.SMTP_USER,
    password: env.SMTP_PASSWORD,
    fromName: env.SMTP_FROM_NAME ?? "",
  };
  if ([raw.host, raw.port, raw.user, raw.password].some((value) => value?.trim())) {
    const parsed = envSchema.safeParse(raw);
    if (!parsed.success) throw new DomainError(EMAIL_ENV_INCOMPLETE);
    return { ...parsed.data, host: parsed.data.host.toLowerCase(), user: parsed.data.user.toLowerCase(), source: "ambiente" };
  }
  if (!emailView(row).configured) return null;
  let password: string;
  try {
    password = decryptSecret(row.smtpPasswordEnc);
  } catch (error) {
    if (error instanceof SecretUnreadableError) return null;
    throw error;
  }
  return { host: row.smtpHost, port: row.smtpPort, user: row.smtpUser, password, fromName: row.smtpFromName, source: "plataforma" };
}

// 465 abre com TLS; 587 começa em texto e sobe para TLS (STARTTLS). A Hostinger aceita as duas.
function smtpTransport(config: SmtpConfig, password: string): MailTransport {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: { user: config.user, pass: password },
    connectionTimeout: 15_000,
  });
}

export async function sendEmail(db: DB, email: Email, deps: MailDeps = {}): Promise<void> {
  const row = await loadPlatformSettings(db);
  const config = smtpConfig(row, deps.env);
  if (!config) throw new DomainError(EMAIL_NOT_CONFIGURED);
  const transport = (deps.transport ?? smtpTransport)(config, config.password);
  const from = config.fromName ? `"${config.fromName.replace(/["\r\n]/g, "")}" <${config.user}>` : config.user;
  await transport.sendMail({ from, to: email.to, subject: email.subject, text: email.text, ...(email.html ? { html: email.html } : {}), ...(email.replyTo ? { replyTo: email.replyTo } : {}) });
}

const formSchema = z.object({
  host: z.string().trim().min(3, "Informe o servidor SMTP.").max(200).regex(/^[a-z0-9.-]+$/i, "O servidor SMTP tem só letras, números, ponto e hífen."),
  port: z.coerce.number().int().refine((value) => value === 465 || value === 587, "Use a porta 465 (SSL) ou 587 (STARTTLS)."),
  user: z.string().trim().email("O usuário é o endereço de e-mail completo."),
  password: z.string().max(300).default(""),
  fromName: z.string().trim().max(80).default(""),
});

// A senha em branco mantém a salva, como nas demais credenciais da plataforma.
export async function saveEmailForm(db: DB, raw: Record<string, unknown>, updatedBy: string, now: Date = new Date()): Promise<void> {
  const parsed = formSchema.safeParse(raw);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]?.message || "Revise os campos.");
  const form = parsed.data;
  const current = await loadPlatformSettings(db);
  if (!form.password && !current.smtpPasswordEnc) throw new DomainError("Informe a senha do e-mail.");
  await db
    .update(platformSettings)
    .set({
      smtpHost: form.host.toLowerCase(),
      smtpPort: form.port,
      smtpUser: form.user.toLowerCase(),
      smtpFromName: form.fromName,
      ...(form.password ? { smtpPasswordEnc: encryptSecret(form.password) } : {}),
      updatedAt: now.toISOString(),
      updatedBy,
    })
    .where(eq(platformSettings.id, "default"));
}
