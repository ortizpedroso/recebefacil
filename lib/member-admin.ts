import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { catalogItems, memberContents, memberModules } from "./schema";

export const MEMBER_KINDS = ["pdf", "link", "texto", "video"] as const;
export type MemberKind = (typeof MEMBER_KINDS)[number];

// Vídeo incorporado externo: só provedores conhecidos, sempre https e sem
// script do lojista. O player roda no iframe do provedor, não no nosso domínio.
export function videoEmbedUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { throw new DomainError("Confira o link do vídeo."); }
  if (url.protocol !== "https:") throw new DomainError("Link de vídeo precisa ser https.");
  const host = url.hostname.toLowerCase();
  if (host === "youtu.be") return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(url.pathname.slice(1))}`;
  if (host.endsWith("youtube.com")) {
    const id = url.searchParams.get("v") || url.pathname.split("/").filter(Boolean).at(-1) || "";
    if (!/^[\w-]{6,}$/.test(id)) throw new DomainError("Confira o link do YouTube.");
    return `https://www.youtube-nocookie.com/embed/${id}`;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = url.pathname.split("/").filter(Boolean).at(-1) || "";
    if (!/^\d+$/.test(id)) throw new DomainError("Confira o link do Vimeo.");
    return `https://player.vimeo.com/video/${id}`;
  }
  if (host.endsWith("pandavideo.com.br") || host.endsWith("b-cdn.net") || host.endsWith("bunnycdn.com") || host.endsWith("mediadelivery.net")) return url.toString();
  throw new DomainError("Use vídeo do YouTube, Vimeo, Panda ou Bunny.");
}

export function validateMemberContent(input: { title: string; kind: string; url: string; text: string }) {
  const title = input.title.trim().slice(0, 160);
  if (title.length < 2) throw new DomainError("Informe o título do conteúdo.");
  const kind = (MEMBER_KINDS as readonly string[]).includes(input.kind) ? input.kind as MemberKind : "link";
  let url = input.url.trim();
  if (kind === "video") url = videoEmbedUrl(url);
  else if (url && !url.startsWith("https://")) throw new DomainError("Link de membros precisa ser https.");
  if (!url && !input.text.trim()) throw new DomainError("Informe um link, vídeo ou texto.");
  return { title, kind, url, text: input.text.trim().slice(0, 5000) };
}

async function ownItem(db: DB, orgId: string, itemId: string) {
  const [item] = await db.select({ id: catalogItems.id }).from(catalogItems).where(and(eq(catalogItems.organizationId, orgId), eq(catalogItems.id, itemId)));
  if (!item) throw new DomainError("Produto não encontrado.");
}

export async function listMemberAdmin(db: DB, orgId: string, itemId: string) {
  await ownItem(db, orgId, itemId);
  const modules = (await db.select().from(memberModules).where(and(eq(memberModules.organizationId, orgId), eq(memberModules.catalogItemId, itemId)))).sort((a, b) => a.sortOrder - b.sortOrder);
  const contents = (await db.select().from(memberContents).where(and(eq(memberContents.organizationId, orgId), eq(memberContents.catalogItemId, itemId)))).sort((a, b) => a.sortOrder - b.sortOrder);
  return { modules, contents };
}

export async function saveMemberModule(db: DB, orgId: string, itemId: string, input: { id?: string; title: string; releaseAfterDays?: number; active?: boolean }, now = new Date()) {
  await ownItem(db, orgId, itemId);
  const title = input.title.trim().slice(0, 160);
  if (title.length < 2) throw new DomainError("Informe o título do módulo.");
  const releaseAfterDays = Math.max(0, Math.min(3650, Math.round(input.releaseAfterDays ?? 0)));
  if (input.id) {
    const updated = await db.update(memberModules).set({ title, releaseAfterDays, active: input.active ?? true, updatedAt: now.toISOString() })
      .where(and(eq(memberModules.organizationId, orgId), eq(memberModules.catalogItemId, itemId), eq(memberModules.id, input.id))).returning({ id: memberModules.id });
    if (!updated.length) throw new DomainError("Módulo não encontrado.");
    return input.id;
  }
  const existing = await db.select().from(memberModules).where(and(eq(memberModules.organizationId, orgId), eq(memberModules.catalogItemId, itemId)));
  const id = randomUUID();
  await db.insert(memberModules).values({ id, organizationId: orgId, catalogItemId: itemId, title, sortOrder: existing.length, active: true, releaseAfterDays, createdAt: now.toISOString(), updatedAt: now.toISOString() });
  return id;
}

export async function saveMemberContent(db: DB, orgId: string, itemId: string, input: { id?: string; moduleId?: string; title: string; kind: string; url: string; text: string; releaseAfterDays?: number; active?: boolean }, now = new Date()) {
  await ownItem(db, orgId, itemId);
  const clean = validateMemberContent(input);
  const moduleId = input.moduleId ?? "";
  if (moduleId) {
    const [mod] = await db.select().from(memberModules).where(and(eq(memberModules.organizationId, orgId), eq(memberModules.catalogItemId, itemId), eq(memberModules.id, moduleId)));
    if (!mod) throw new DomainError("Módulo não encontrado.");
  }
  const releaseAfterDays = Math.max(0, Math.min(3650, Math.round(input.releaseAfterDays ?? 0)));
  if (input.id) {
    const updated = await db.update(memberContents).set({ ...clean, moduleId, releaseAfterDays, active: input.active ?? true, updatedAt: now.toISOString() })
      .where(and(eq(memberContents.organizationId, orgId), eq(memberContents.catalogItemId, itemId), eq(memberContents.id, input.id))).returning({ id: memberContents.id });
    if (!updated.length) throw new DomainError("Conteúdo não encontrado.");
    return input.id;
  }
  const existing = await db.select().from(memberContents).where(and(eq(memberContents.organizationId, orgId), eq(memberContents.catalogItemId, itemId)));
  const id = randomUUID();
  await db.insert(memberContents).values({ id, organizationId: orgId, catalogItemId: itemId, moduleId, ...clean, sortOrder: existing.length, active: true, releaseAfterDays, createdAt: now.toISOString(), updatedAt: now.toISOString() });
  return id;
}

export async function deleteMemberModule(db: DB, orgId: string, itemId: string, moduleId: string) {
  await db.update(memberContents).set({ moduleId: "" }).where(and(eq(memberContents.organizationId, orgId), eq(memberContents.catalogItemId, itemId), eq(memberContents.moduleId, moduleId)));
  await db.delete(memberModules).where(and(eq(memberModules.organizationId, orgId), eq(memberModules.catalogItemId, itemId), eq(memberModules.id, moduleId)));
}

export async function deleteMemberContent(db: DB, orgId: string, itemId: string, contentId: string) {
  await db.delete(memberContents).where(and(eq(memberContents.organizationId, orgId), eq(memberContents.catalogItemId, itemId), eq(memberContents.id, contentId)));
}

async function move(db: DB, table: typeof memberModules | typeof memberContents, orgId: string, itemId: string, id: string, direction: -1 | 1) {
  const rows = (await db.select().from(table).where(and(eq(table.organizationId, orgId), eq(table.catalogItemId, itemId)))).sort((a, b) => a.sortOrder - b.sortOrder);
  const index = rows.findIndex((r) => r.id === id);
  const other = rows[index + direction];
  if (index < 0 || !other) return;
  const current = rows[index];
  await db.transaction(async (tx) => {
    await tx.update(table).set({ sortOrder: other.sortOrder }).where(eq(table.id, current.id));
    await tx.update(table).set({ sortOrder: current.sortOrder }).where(eq(table.id, other.id));
  });
}
export const moveMemberModule = (db: DB, orgId: string, itemId: string, id: string, direction: -1 | 1) => move(db, memberModules, orgId, itemId, id, direction);
export const moveMemberContent = (db: DB, orgId: string, itemId: string, id: string, direction: -1 | 1) => move(db, memberContents, orgId, itemId, id, direction);
