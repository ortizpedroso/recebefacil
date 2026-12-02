import { eq } from "drizzle-orm";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { MAX_PHOTO_BYTES } from "./photo-limits";
import { organizationLogos } from "./schema";

// O PDF do recibo só embute JPG e PNG, então o logo não aceita WebP como a foto de produto.
const SIGNATURES: { mime: "image/jpeg" | "image/png"; format: "jpg" | "png"; matches: (bytes: Uint8Array) => boolean }[] = [
  { mime: "image/jpeg", format: "jpg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", format: "png", matches: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
];

export type Logo = { mime: string; base64: string };

// O tipo vale pelo conteúdo do arquivo, não pelo que o navegador declarou.
export function parseLogo(bytes: Uint8Array): Logo {
  if (bytes.length === 0) throw new DomainError("O arquivo do logo está vazio.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new DomainError("O logo passa de 1 MB. Escolha uma imagem menor.");
  const found = SIGNATURES.find((signature) => signature.matches(bytes));
  if (!found) throw new DomainError("Use um logo em JPG ou PNG.");
  return { mime: found.mime, base64: Buffer.from(bytes).toString("base64") };
}

export function logoFormat(mime: string): "jpg" | "png" | null {
  return SIGNATURES.find((signature) => signature.mime === mime)?.format ?? null;
}

export async function saveLogo(db: DB, organizationId: string, logo: Logo) {
  await db.transaction(async (tx) => {
    await tx.delete(organizationLogos).where(eq(organizationLogos.organizationId, organizationId));
    await tx.insert(organizationLogos).values({ organizationId, mime: logo.mime, bytes: logo.base64, createdAt: new Date().toISOString() });
  });
}

export async function removeLogo(db: DB, organizationId: string) {
  await db.delete(organizationLogos).where(eq(organizationLogos.organizationId, organizationId));
}

export async function loadLogo(db: DB, organizationId: string) {
  const [row] = await db.select().from(organizationLogos).where(eq(organizationLogos.organizationId, organizationId));
  return row ? { mime: row.mime, bytes: Buffer.from(row.bytes, "base64"), version: row.createdAt } : null;
}

// Só para saber se existe e qual é a versão (cache da imagem), sem ler os bytes.
export async function logoVersion(db: DB, organizationId: string) {
  const [row] = await db.select({ createdAt: organizationLogos.createdAt }).from(organizationLogos).where(eq(organizationLogos.organizationId, organizationId));
  return row ? row.createdAt : null;
}
