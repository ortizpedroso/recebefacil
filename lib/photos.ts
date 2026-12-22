import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { catalogImages, catalogItems } from "./schema";
import { getObject, putObject } from "./storage";
import { MAX_PHOTO_BYTES, MAX_PRODUCT_IMAGES, STORAGE_QUOTA_BYTES } from "./photo-limits";

export { MAX_PHOTO_BYTES, MAX_PRODUCT_IMAGES, STORAGE_QUOTA_BYTES };

const SIGNATURES: { mime: string; ext: string; matches: (bytes: Uint8Array) => boolean }[] = [
  { mime: "image/jpeg", ext: "jpg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", matches: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: "image/webp", ext: "webp", matches: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
];

export type Photo = { mime: string; ext: string; bytes: Uint8Array; base64: string };

// O tipo vale pelo conteúdo do arquivo, não pelo que o navegador declarou.
export function parsePhoto(bytes: Uint8Array): Photo {
  if (bytes.length === 0) throw new DomainError("A foto está vazia.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new DomainError("A imagem passa de 10 MB. Escolha uma imagem menor.");
  const found = SIGNATURES.find((signature) => signature.matches(bytes));
  if (!found) throw new DomainError("Use uma imagem JPG, PNG ou WebP.");
  return { mime: found.mime, ext: found.ext, bytes, base64: Buffer.from(bytes).toString("base64") };
}

export async function storageUsageBytes(db: DB, organizationId: string): Promise<number> {
  const rows = await db.select({ sizeBytes: catalogImages.sizeBytes, bytes: catalogImages.bytes }).from(catalogImages).where(eq(catalogImages.organizationId, organizationId));
  return rows.reduce((sum, row) => sum + (row.sizeBytes || Math.max(0, Math.floor(row.bytes.length * 3 / 4) - 2)), 0);
}

export function assertStorageQuota(usedBytes: number, incomingBytes: number, quotaBytes = STORAGE_QUOTA_BYTES) {
  if (usedBytes + incomingBytes > quotaBytes) {
    throw new DomainError("Você atingiu 1 GB de imagens incluído. Apague imagens antigas ou fale com o suporte para ampliar.");
  }
}

// Galeria: até 10 imagens por produto. Com R2 configurado, o arquivo vai para
// o R2 e o banco guarda só a chave; sem R2, fica no banco (dev/local).
export async function saveCatalogPhotos(db: DB, organizationId: string, itemId: string, photos: Photo[], deps: { fetch?: typeof fetch; env?: Record<string, string | undefined>; now?: Date; replace?: boolean } = {}) {
  const [item] = await db.select().from(catalogItems).where(and(eq(catalogItems.organizationId, organizationId), eq(catalogItems.id, itemId)));
  if (!item) throw new DomainError("Item não encontrado.");
  const existing = await db.select().from(catalogImages).where(and(eq(catalogImages.organizationId, organizationId), eq(catalogImages.catalogItemId, itemId)));
  if ((deps.replace ? 0 : existing.length) + photos.length > MAX_PRODUCT_IMAGES) throw new DomainError(`Cada produto pode ter até ${MAX_PRODUCT_IMAGES} imagens.`);
  assertStorageQuota((await storageUsageBytes(db, organizationId)) - (deps.replace ? existing.reduce((sum, r) => sum + (r.sizeBytes || 0), 0) : 0), photos.reduce((sum, p) => sum + p.bytes.length, 0));
  const now = deps.now ?? new Date();
  if (deps.replace) await db.delete(catalogImages).where(and(eq(catalogImages.organizationId, organizationId), eq(catalogImages.catalogItemId, itemId)));
  const ids: string[] = [];
  for (const [index, photo] of photos.entries()) {
    const id = randomUUID();
    const key = `produtos/${organizationId}/${itemId}/${id}.${photo.ext}`;
    const storedInR2 = await putObject(key, photo.bytes, photo.mime, deps.fetch, deps.env);
    await db.insert(catalogImages).values({
      id, organizationId, catalogItemId: itemId, mime: photo.mime,
      bytes: storedInR2 ? "" : photo.base64,
      storageKey: storedInR2 ? key : "",
      sizeBytes: photo.bytes.length,
      sortOrder: (deps.replace ? 0 : existing.length) + index,
      createdAt: now.toISOString(),
    });
    ids.push(id);
  }
  return ids;
}

// Compatibilidade: foto única antiga substitui a galeria, como antes.
export async function saveCatalogPhoto(db: DB, organizationId: string, itemId: string, photo: Photo) {
  return (await saveCatalogPhotos(db, organizationId, itemId, [photo], { replace: true }))[0];
}

export async function listCatalogPhotos(db: DB, organizationId: string, itemId: string) {
  return (await db.select({ id: catalogImages.id, sortOrder: catalogImages.sortOrder }).from(catalogImages)
    .where(and(eq(catalogImages.organizationId, organizationId), eq(catalogImages.catalogItemId, itemId))))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

async function photoBytes(row: typeof catalogImages.$inferSelect) {
  if (row.storageKey) {
    const bytes = await getObject(row.storageKey);
    return bytes ? { mime: row.mime, bytes } : null;
  }
  return { mime: row.mime, bytes: Buffer.from(row.bytes, "base64") };
}

export async function loadCatalogPhoto(db: DB, organizationId: string, photoId: string) {
  const [row] = await db.select().from(catalogImages).where(and(eq(catalogImages.organizationId, organizationId), eq(catalogImages.id, photoId)));
  return row ? photoBytes(row) : null;
}

// Só para a rota que já provou o acesso por assinatura.
export async function loadCatalogPhotoAnyOrg(db: DB, photoId: string) {
  const [row] = await db.select().from(catalogImages).where(eq(catalogImages.id, photoId));
  return row ? photoBytes(row) : null;
}
