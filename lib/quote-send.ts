import { and, eq, sql } from "drizzle-orm";
import { whatsAppHref } from "./dates";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { cents } from "./money";
import type { LineInput, QuoteInput } from "./quote";
import { createQuote, loadQuote, sendQuote, updateQuote } from "./quotes";
import { catalogItems, clients } from "./schema";
import { quoteLink } from "./short-link";
import { insertCatalog } from "./tenant";

type OrgRef = { id: string; viewerKey: string; timezone: string };

// A linha nova que o profissional quis guardar vira item do cadastro, para o próximo orçamento sair com um toque.
// Quem já tem um item ativo com o mesmo nome não ganha um segundo: a linha passa a apontar para o que existe.
export async function saveLinesToCatalog(db: DB, organizationId: string, lines: readonly LineInput[]): Promise<LineInput[]> {
  const result: LineInput[] = [];
  for (const { saveToCatalog, ...line } of lines) {
    const name = line.description.trim();
    if (!saveToCatalog || line.catalogItemId || !name || line.unitCents < 1) {
      result.push(line);
      continue;
    }
    const [same] = await db
      .select({ id: catalogItems.id })
      .from(catalogItems)
      .where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.active, true), sql`lower(${catalogItems.name}) = ${name.toLowerCase()}`))
      .limit(1);
    const catalogItemId = same?.id ?? (await insertCatalog(db, organizationId, { kind: line.kind === "material" ? "produto" : "servico", name, description: line.includes, category: "", sku: "", priceCents: cents(line.unitCents) }));
    result.push({ ...line, catalogItemId });
  }
  return result;
}

export function quoteShareText(input: { name: string; code: string; company: string; link: string; revision: number }): string {
  const first = input.name.trim().split(/\s+/)[0];
  const hello = first ? `Olá, ${first}!` : "Olá!";
  return input.revision > 1
    ? `${hello} Atualizei o orçamento ${input.code} de ${input.company}. Confira a versão ${input.revision} por aqui: ${input.link}`
    : `${hello} Segue o orçamento ${input.code} de ${input.company}. Veja o que está incluído e aprove por aqui: ${input.link}`;
}

export type SubmitResult = { id: string; sent: boolean; sendError: string | null; link: string; whatsappUrl: string | null };

// Um passo só: guarda os itens novos, cria ou atualiza e, se for para enviar, já marca como enviado e deixa a mensagem pronta.
// Se o envio falhar, por exemplo por plano vencido, o orçamento fica salvo como rascunho e o motivo volta junto.
export async function submitQuote(db: DB, org: OrgRef, raw: QuoteInput, options: { quoteId?: string; send: boolean; today: string; origin: string }): Promise<SubmitResult> {
  const input = { ...raw, lines: await saveLinesToCatalog(db, org.id, raw.lines) };
  const id = options.quoteId ?? (await createQuote(db, org.id, input));
  if (options.quoteId) await updateQuote(db, org.id, id, input, options.today);
  let sendError: string | null = null;
  let view = (await loadQuote(db, id, options.today, org.id))!;
  if (options.send && view.status === "rascunho") {
    try {
      await sendQuote(db, org, id);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      sendError = error.message;
    }
    view = (await loadQuote(db, id, options.today, org.id))!;
  }
  const link = quoteLink(options.origin, id);
  let phone = view.contactPhone;
  if (view.clientId) {
    const [client] = await db.select({ phone: clients.whatsapp }).from(clients).where(and(eq(clients.organizationId, org.id), eq(clients.id, view.clientId)));
    phone = client?.phone ?? "";
  }
  const sent = options.send && sendError === null && view.status !== "rascunho";
  const whatsappUrl = sent && phone ? whatsAppHref(phone, quoteShareText({ name: view.clientName, code: view.code, company: view.companyName, link, revision: view.revision })) : null;
  return { id, sent, sendError, link, whatsappUrl };
}
