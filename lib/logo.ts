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

function readUint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

// Dimensão máxima do logo: evita uma imagem "bomba" (ex.: PNG declarando 100000×100000) derrubar o recibo.
const MAX_LOGO_DIMENSION = 4096;

// CRC-32 (IEEE 802.3), o mesmo usado nos chunks PNG.
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Valida o arquivo PNG por inteiro: assinatura, IHDR com dimensões dentro do teto, CRC de cada chunk e IEND no final.
function isValidPng(bytes: Uint8Array): boolean {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 45) return false; // assinatura + IHDR + IEND
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return false;
  }
  let offset = 8;
  let hasIhdr = false;
  let hasIend = false;
  while (offset + 8 <= bytes.length) {
    const length = readUint32(bytes, offset);
    if (length < 0 || length > 0x7fffffff) return false;
    const chunkEnd = offset + 8 + length;
    if (chunkEnd + 4 > bytes.length) return false; // chunk truncado
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const expectedCrc = readUint32(bytes, chunkEnd);
    if (expectedCrc !== crc32(bytes.subarray(offset + 4, chunkEnd))) return false; // IDAT corrompido cai aqui
    if (type === "IHDR") {
      if (length !== 13) return false;
      const width = readUint32(bytes, offset + 8);
      const height = readUint32(bytes, offset + 12);
      if (width <= 0 || height <= 0 || width > MAX_LOGO_DIMENSION || height > MAX_LOGO_DIMENSION) return false;
      hasIhdr = true;
    } else if (type === "IEND") {
      if (length !== 0) return false;
      hasIend = true;
    }
    offset = chunkEnd + 4;
  }
  return hasIhdr && hasIend && offset === bytes.length;
}

// Start of Frame (SOFn): o marcador JPEG que carrega altura e largura. 0xC4 (DHT), 0xC8 (JPG) e 0xCC (DAC) não são SOF.
function isSof(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

// Valida o arquivo JPEG por inteiro: caminha pelos marcadores, lê o SOF (altura/largura) e exige EOI no final.
function isValidJpeg(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset = 2;
  let foundSof = false;
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return false;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) return false;
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xd9) return foundSof; // EOI
    if (marker === 0xda) {
      // SOS: dados comprimidos até o EOI. 0xFF 0x00 é byte recheado, 0xFF D0-D7 são reinícios.
      if (!foundSof) return false;
      let index = offset;
      while (index < bytes.length - 1) {
        if (bytes[index] === 0xff && bytes[index + 1] === 0xd9) return true;
        if (bytes[index] === 0xff && bytes[index + 1] === 0x00) index += 2;
        else index += 1;
      }
      return false;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue; // marcadores sem comprimento (TEM, RSTn, SOI)
    if (offset + 2 > bytes.length) return false;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return false;
    if (isSof(marker)) {
      if (length < 8 || offset + 8 > bytes.length) return false;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (width <= 0 || height <= 0 || width > MAX_LOGO_DIMENSION || height > MAX_LOGO_DIMENSION) return false;
      foundSof = true;
    }
    offset += length; // o comprimento inclui os 2 bytes dele mesmo
  }
  return false;
}

// O logo é válido só quando a imagem inteira decodifica (não basta a assinatura). Usado no upload e de novo
// antes de renderizar o PDF, para um logo antigo/corrompido nunca derrubar o cabeçalho.
export function isValidLogoBytes(bytes: Uint8Array, format: "jpg" | "png"): boolean {
  return format === "png" ? isValidPng(bytes) : isValidJpeg(bytes);
}

// O tipo vale pelo conteúdo do arquivo, não pelo que o navegador declarou. Arquivo truncado ou corrompido é recusado.
export function parseLogo(bytes: Uint8Array): Logo {
  if (bytes.length === 0) throw new DomainError("O arquivo do logo está vazio.");
  if (bytes.length > MAX_PHOTO_BYTES) throw new DomainError("O logo passa de 1 MB. Escolha uma imagem menor.");
  const found = SIGNATURES.find((signature) => signature.matches(bytes));
  if (!found || !isValidLogoBytes(bytes, found.format)) throw new DomainError("Use um logo em JPG ou PNG válido.");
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
