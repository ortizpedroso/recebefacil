import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError } from "./errors";
import { loadLogo, logoVersion, parseLogo, removeLogo, saveLogo } from "./logo";
import { addOrganization, testDatabase } from "./test-support";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

test("parseLogo aceita JPG e PNG pelo conteúdo do arquivo", () => {
  assert.equal(parseLogo(PNG).mime, "image/png");
  assert.equal(parseLogo(JPG).mime, "image/jpeg");
  assert.equal(parseLogo(PNG).base64, Buffer.from(PNG).toString("base64"));
});

test("parseLogo recusa vazio, WebP, texto e arquivo grande", () => {
  const bad = (bytes: Uint8Array, message: RegExp) => assert.throws(() => parseLogo(bytes), (error: unknown) => error instanceof DomainError && message.test(error.message));
  bad(new Uint8Array(0), /vazio/);
  bad(WEBP, /JPG ou PNG/);
  bad(new TextEncoder().encode("<svg></svg>"), /JPG ou PNG/);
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
