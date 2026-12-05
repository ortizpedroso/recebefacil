process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readShortCode, shortCode } from "./short-link";

const SECRET = "s".repeat(40);

test("o código curto de cobrança e de produto volta ao mesmo id e tem tamanho fixo", () => {
  for (const kind of ["charge", "product"] as const) {
    const id = randomUUID();
    const code = shortCode({ kind, id }, SECRET);
    assert.ok(code);
    assert.equal(code.length, 31);
    assert.match(code, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(readShortCode(code, SECRET), { kind, id });
  }
});

test("código adulterado, de outro tipo, de outro segredo ou com tamanho errado não abre nada", () => {
  const id = randomUUID();
  const code = shortCode({ kind: "charge", id }, SECRET)!;
  const flipped = code.slice(0, 5) + (code[5] === "A" ? "B" : "A") + code.slice(6);
  assert.equal(readShortCode(flipped, SECRET), null, "um caractere do id mudado");
  assert.equal(readShortCode(`p${code.slice(1)}`, SECRET), null, "trocar cobrança por produto");
  assert.equal(readShortCode(code, "t".repeat(40)), null, "outro segredo");
  assert.equal(readShortCode(code.slice(0, 30), SECRET), null, "curto demais");
  assert.equal(readShortCode(`${code}x`, SECRET), null, "longo demais");
  assert.equal(readShortCode(`${code.slice(0, 23)}AAAAAAAA`, SECRET), null, "assinatura inventada");
});

test("id que não é UUID não gera código curto", () => {
  assert.equal(shortCode({ kind: "charge", id: "ch-1" }, SECRET), null);
  assert.equal(shortCode({ kind: "product", id: randomUUID().toUpperCase() }, SECRET), null);
});

test("o código do orçamento volta como orçamento e não vale como cobrança", () => {
  const id = randomUUID();
  const code = shortCode({ kind: "quote", id }, SECRET)!;
  assert.equal(code[0], "q");
  assert.deepEqual(readShortCode(code, SECRET), { kind: "quote", id });
  assert.equal(readShortCode(`c${code.slice(1)}`, SECRET), null);
});
