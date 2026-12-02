import { and, eq, ne, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { canMember, type Role } from "./access";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { clients, fiscalDocuments, sales } from "./schema";

export type FiscalRow = {
  id: string;
  saleId: string;
  status: string;
  number: number | null;
  series: string | null;
  accessKey: string | null;
  issuedAt: string | null;
  totalCents: number;
  clientDocument: string | null;
};

export type IssueResult = { ok: true; documentId: string } | { ok: false; error: string };

const SERIES = "1";

// Nota pendente: nasce quando a venda quita, com o total e o documento do cliente. Sem número, série, chave nem data.
// Uma nota por venda: se já existe (pendente, emitida ou cancelada), não cria outra. Quem chama decide o savepoint.
export async function createPendingFiscalDocument(tx: DB, organizationId: string, saleId: string): Promise<string | null> {
  const [sale] = await tx.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
  if (!sale) return null;
  const [existing] = await tx
    .select({ id: fiscalDocuments.id })
    .from(fiscalDocuments)
    .where(and(eq(fiscalDocuments.organizationId, organizationId), eq(fiscalDocuments.saleId, saleId)))
    .limit(1);
  if (existing) return null;
  const [client] = await tx.select({ document: clients.document }).from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.id, sale.clientId)));
  const documentId = randomUUID();
  await tx.insert(fiscalDocuments).values({
    id: documentId,
    organizationId,
    saleId,
    number: null,
    series: null,
    status: "pendente",
    totalCents: sale.totalCents,
    accessKey: null,
    issuedAt: null,
    clientDocument: client?.document || null,
  });
  return documentId;
}

// Emissão manual: converte a nota pendente da venda em emitida (mesmo id). Só quem tem fiscal.emitir emite.
export async function issueFiscalDocument(db: DB, organizationId: string, saleId: string, ctx: { role: Role; permissions?: string | null; now?: Date }): Promise<IssueResult> {
  if (!canMember(ctx, "fiscal.emitir")) return { ok: false, error: "Seu papel não pode fazer esta ação." };
  const issuedAt = (ctx.now ?? new Date()).toISOString();
  try {
    return await db.transaction(async (transaction): Promise<IssueResult> => {
      const tx = transaction as DB;
      const [sale] = await tx.select().from(sales).where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)));
      if (!sale || sale.status === "cancelada") return { ok: false, error: "Venda indisponível para nota." };
      const [client] = await tx.select({ document: clients.document }).from(clients).where(and(eq(clients.organizationId, organizationId), eq(clients.id, sale.clientId)));
      const document = client?.document || null;
      const documents = await tx.select().from(fiscalDocuments).where(and(eq(fiscalDocuments.organizationId, organizationId), eq(fiscalDocuments.saleId, saleId)));
      if (documents.some((doc) => doc.status === "emitida")) return { ok: false, error: "Esta venda já tem nota emitida." };
      const [last] = await tx
        .select({ max: sql<number>`coalesce(max(${fiscalDocuments.number}), 0)` })
        .from(fiscalDocuments)
        .where(and(eq(fiscalDocuments.organizationId, organizationId), eq(fiscalDocuments.series, SERIES)));
      const number = Number(last?.max ?? 0) + 1;
      const accessKey = `00${String(number).padStart(8, "0")}${organizationId.replace(/\D/g, "").padEnd(34, "0")}`.slice(0, 44);
      const pending = documents.find((doc) => doc.status === "pendente");
      if (pending) {
        await tx.update(fiscalDocuments).set({ status: "emitida", number, series: SERIES, accessKey, issuedAt, totalCents: sale.totalCents, clientDocument: document }).where(eq(fiscalDocuments.id, pending.id));
        return { ok: true, documentId: pending.id };
      }
      const documentId = randomUUID();
      await tx.insert(fiscalDocuments).values({ id: documentId, organizationId, saleId, number, series: SERIES, status: "emitida", totalCents: sale.totalCents, accessKey, issuedAt, clientDocument: document });
      return { ok: true, documentId };
    });
  } catch (error) {
    if (error instanceof DomainError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function loadFiscalScreen(db: DB, organizationId: string, role: Role, permissions?: string | null): Promise<{ documents: FiscalRow[]; canAct: boolean; salesWithoutNota: { id: string; totalCents: number; status: string }[] }> {
  const [rows, saleRows, emittedRows] = await Promise.all([
    db.select().from(fiscalDocuments).where(eq(fiscalDocuments.organizationId, organizationId)),
    db.select({ id: sales.id, totalCents: sales.totalCents, status: sales.status }).from(sales).where(and(eq(sales.organizationId, organizationId), ne(sales.status, "cancelada"))),
    db.select({ saleId: fiscalDocuments.saleId }).from(fiscalDocuments).where(and(eq(fiscalDocuments.organizationId, organizationId), eq(fiscalDocuments.status, "emitida"))),
  ]);
  const member = { role, permissions };
  const emitted = new Set(emittedRows.map((row) => row.saleId));
  const documents: FiscalRow[] = rows.map((row) => ({
    id: row.id,
    saleId: row.saleId,
    status: row.status,
    number: row.number,
    series: row.series,
    accessKey: row.accessKey,
    issuedAt: row.issuedAt,
    totalCents: row.totalCents,
    clientDocument: canMember(member, "clientes.dados") ? row.clientDocument : null,
  }));
  return { documents, canAct: canMember(member, "fiscal.emitir"), salesWithoutNota: saleRows.filter((sale) => !emitted.has(sale.id)) };
}