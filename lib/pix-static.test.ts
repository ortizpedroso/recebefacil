import assert from "node:assert/strict";
import test from "node:test";
import { crc16, pixKeyOf, staticPixPayload } from "./pix-static";

test("o CRC confere com o exemplo do manual do BR Code do Banco Central", () => {
  const example = "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304";
  assert.equal(crc16(example), "1D3D");
});

test("o código leva a chave, o valor com centavos, o nome sem acento e termina no CRC dele mesmo", () => {
  const payload = staticPixPayload({ key: "contato@Loja.com", merchant: "Pipoca da Joana & Cia", amountCents: 204133 })!;
  assert.match(payload, /0014br\.gov\.bcb\.pix0116contato@loja\.com/);
  assert.ok(payload.includes("54072041.33"), "valor 2041.33 com 7 caracteres");
  assert.match(payload, /5919PIPOCA DA JOANA CIA/);
  assert.match(payload, /6006BRASIL/);
  assert.equal(payload.slice(-4), crc16(payload.slice(0, -4)));
});

test("só gera com chave inequívoca: onze dígitos soltos podem ser CPF ou celular", () => {
  assert.equal(pixKeyOf("+55 (11) 98877-1020"), "+5511988771020");
  assert.equal(pixKeyOf("390.533.447-05"), "39053344705");
  assert.equal(pixKeyOf("11.444.777/0001-61"), "11444777000161");
  assert.equal(pixKeyOf("123E4567-E12B-12D1-A456-426655440000"), "123e4567-e12b-12d1-a456-426655440000");
  assert.equal(pixKeyOf("11988771020"), null);
  assert.equal(pixKeyOf("(11) 98877-1020"), null);
  assert.equal(staticPixPayload({ key: "11988771020", merchant: "Loja", amountCents: 100 }), null);
  assert.equal(staticPixPayload({ key: "a@b.com", merchant: "Loja", amountCents: 0 }), null);
});
