import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { onlyDigits } from "./documents";
import { findLinkProduct } from "./pay-page";
import { DEMO_READ_ONLY, PUBLIC_DEMO_KEY } from "./onboarding";
import { allowAttempt, FORM_LIMIT } from "./rate-limit";
import { DomainError } from "./errors";
import { leads, organizations } from "./schema";

export type LeadInput = { nome: string; whatsapp: string; mensagem: string; organizationId: string; catalogItemId: string };
export type LeadResult = { ok: true } | { ok: false; error: string };

const MAX_NAME = 120;
const MAX_MESSAGE = 1000;

// WhatsApp válido tem de 10 a 13 dígitos (DDD, número e, se vier, o 55 do país).
export function validWhatsapp(value: string): boolean {
  const digits = onlyDigits(value).length;
  return digits >= 10 && digits <= 13;
}

// Formulário de interesse (imóvel): grava o lead e nada mais. Não cria venda, cobrança nem cliente.
export async function createLead(db: DB, input: LeadInput, ctx: { ip: string | null; now?: Date }): Promise<LeadResult> {
  const now = ctx.now ?? new Date();
  if (ctx.ip && !(await allowAttempt(db, `form:${ctx.ip}`, FORM_LIMIT, now))) return { ok: false, error: "limite de envios atingido" };
  const nome = String(input.nome ?? "").trim();
  const whatsapp = String(input.whatsapp ?? "").trim();
  const mensagem = String(input.mensagem ?? "").trim();
  if (!nome || nome.length > MAX_NAME || !validWhatsapp(whatsapp) || mensagem.length > MAX_MESSAGE) return { ok: false, error: "dados incompletos" };
  // O produto precisa ser da empresa informada: um lead nunca cai na empresa errada.
  const product = input.catalogItemId ? await findLinkProduct(db, input.catalogItemId, input.organizationId) : null;
  if (!product) return { ok: false, error: "dados incompletos" };
  const [org] = await db.select({ viewerKey: organizations.viewerKey }).from(organizations).where(eq(organizations.id, product.organizationId));
  if (org?.viewerKey === PUBLIC_DEMO_KEY) return { ok: false, error: DEMO_READ_ONLY };
  await db.insert(leads).values({ id: randomUUID(), organizationId: product.organizationId, catalogItemId: product.id, name: nome, whatsapp, message: mensagem, createdAt: now.toISOString() });
  return { ok: true };
}

// Apagamento (LGPD): o lead some de vez. Lead de outra empresa ou inexistente rejeita e nada é apagado.
export async function eraseLead(db: DB, organizationId: string, leadId: string): Promise<void> {
  const removed = await db.delete(leads).where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId))).returning({ id: leads.id });
  if (removed.length === 0) throw new DomainError("Lead não encontrado.");
}

export type LeadRow = { id: string; name: string; whatsapp: string; message: string; catalogItemId: string; createdAt: string };

// Lista os leads da empresa para o painel do vendedor.
export async function loadLeads(db: DB, organizationId: string): Promise<LeadRow[]> {
  return db
    .select({ id: leads.id, name: leads.name, whatsapp: leads.whatsapp, message: leads.message, catalogItemId: leads.catalogItemId, createdAt: leads.createdAt })
    .from(leads)
    .where(eq(leads.organizationId, organizationId));
}