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
export type MailDeps = { transport?: (row: PlatformSettingsRow, password: string) => MailTransport };

export const EMAIL_NOT_CONFIGURED = "O envio de e-mail não está configurado. Preencha os dados em Plataforma, E-mail.";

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

// 465 abre com TLS; 587 começa em texto e sobe para TLS (STARTTLS). A Hostinger aceita as duas.
function smtpTransport(row: PlatformSettingsRow, password: string): MailTransport {
  return nodemailer.createTransport({
    host: row.smtpHost,
    port: row.smtpPort,
    secure: row.smtpPort === 465,
    requireTLS: row.smtpPort !== 465,
    auth: { user: row.smtpUser, pass: password },
    connectionTimeout: 15_000,
  });
}

export async function sendEmail(db: DB, email: Email, deps: MailDeps = {}): Promise<void> {
  const row = await loadPlatformSettings(db);
  if (!emailView(row).configured) throw new DomainError(EMAIL_NOT_CONFIGURED);
  let password: string;
  try {
    password = decryptSecret(row.smtpPasswordEnc);
  } catch (error) {
    if (error instanceof SecretUnreadableError) throw new DomainError(EMAIL_NOT_CONFIGURED);
    throw error;
  }
  const transport = (deps.transport ?? smtpTransport)(row, password);
  const from = row.smtpFromName ? `"${row.smtpFromName.replace(/["\r\n]/g, "")}" <${row.smtpUser}>` : row.smtpUser;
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
