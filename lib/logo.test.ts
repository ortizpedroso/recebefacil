import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError } from "./errors";
import { loadLogo, logoVersion, parseLogo, removeLogo, saveLogo } from "./logo";
import { addOrganization, testDatabase } from "./test-support";

// Imagens reais (1x1), para provar que o logo decodifica por inteiro — não só pela assinatura.
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
const JPG = new Uint8Array(Buffer.from("/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABykX//Z", "base64"));
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const PNG_TRUNCADO = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPG_TRUNCADO = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

test("parseLogo aceita JPG e PNG pelo conteúdo do arquivo", () => {
  assert.equal(parseLogo(PNG).mime, "image/png");
  assert.equal(parseLogo(JPG).mime, "image/jpeg");
  assert.equal(parseLogo(PNG).base64, Buffer.from(PNG).toString("base64"));
});

test("parseLogo recusa vazio, WebP, texto, imagem truncada e arquivo grande", () => {
  const bad = (bytes: Uint8Array, message: RegExp) => assert.throws(() => parseLogo(bytes), (error: unknown) => error instanceof DomainError && message.test(error.message));
  bad(new Uint8Array(0), /vazio/);
  bad(WEBP, /JPG ou PNG/);
  bad(new TextEncoder().encode("<svg></svg>"), /JPG ou PNG/);
  bad(PNG_TRUNCADO, /JPG ou PNG/);
  bad(JPG_TRUNCADO, /JPG ou PNG/);
  bad(new Uint8Array(1_048_577).fill(0xff, 0, 3), /1 MB/);
});

test("saveLogo guarda um logo por empresa, troca o anterior e removeLogo apaga", async () => {
  const db = await testDatabase();
  const a = await addOrganization(db, "org-logo-a");
  const b = await addOrganization(db, "org-logo-b");
  assert.equal(await loadLogo(db, a), null);
  assert.equal(await logoVersion(db, a), null);
  await saveLogo(db, a, parseLogo(PNG));
  await saveLogo(db, b, parseLogo(JPG));
  await saveLogo(db, a, parseLogo(JPG));
  const logoA = await loadLogo(db, a);
  assert.equal(logoA?.mime, "image/jpeg");
  assert.deepEqual([...(logoA?.bytes ?? [])], [...JPG]);
  await removeLogo(db, a);
  assert.equal(await loadLogo(db, a), null);
  assert.equal((await loadLogo(db, b))?.mime, "image/jpeg");
});

// --- Ajudantes para montar PNG sintéticos com CRC válido, provando que a validação decodifica de verdade. ---
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeUint32(value: number, out: Uint8Array, offset: number) {
  out[offset] = (value >>> 24) & 0xff;
  out[offset + 1] = (value >>> 16) & 0xff;
  out[offset + 2] = (value >>> 8) & 0xff;
  out[offset + 3] = value & 0xff;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeUint32(data.length, out, 0);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  writeUint32(crc32(out.subarray(4, 8 + data.length)), out, 8 + data.length);
  return out;
}

// PNG mínimo (IHDR + IDAT + IEND) com CRC válido. O IDAT é um zlib falso, mas a validação só confere estrutura e CRC.
function buildPng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  writeUint32(width, ihdr, 0);
  writeUint32(height, ihdr, 4);
  ihdr[8] = 8; // profundidade de bits
  ihdr[9] = 6; // tipo de cor RGBA
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", Uint8Array.from([1, 2, 3, 4])),
    pngChunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// Corrompe um byte do IDAT para invalidar o CRC do chunk.
function corruptIdat(bytes: Uint8Array): Uint8Array {
  const copy = bytes.slice();
  for (let i = 8; i + 8 <= copy.length; ) {
    const length = (copy[i] << 24) | (copy[i + 1] << 16) | (copy[i + 2] << 8) | copy[i + 3];
    const type = String.fromCharCode(copy[i + 4], copy[i + 5], copy[i + 6], copy[i + 7]);
    if (type === "IDAT") {
      copy[i + 8] ^= 0xff;
      break;
    }
    i += 12 + length;
  }
  return copy;
}

test("parseLogo recusa PNG com dimensões gigantes (bomba) e IDAT corrompido", () => {
  const bad = (bytes: Uint8Array) => assert.throws(() => parseLogo(bytes), (error: unknown) => error instanceof DomainError && /JPG ou PNG/.test(error.message));
  bad(buildPng(5000, 5000));
  bad(corruptIdat(buildPng(1, 1)));
  assert.equal(parseLogo(buildPng(1, 1)).mime, "image/png");
});

test("parseLogo recusa JPEG sem SOF (sem dimensões)", () => {
  const jpgSemSof = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]); // SOI + EOI, sem SOF
  assert.throws(() => parseLogo(jpgSemSof), (error: unknown) => error instanceof DomainError && /JPG ou PNG/.test(error.message));
});
