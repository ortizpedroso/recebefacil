import assert from "node:assert/strict";
import test from "node:test";
import { ownerCodeOk } from "./auth";
import { isPlatformOwner } from "./platform-owner";

const env = { PLATFORM_OWNER_EMAILS: " Dono@Plataforma.com.br , outra@pessoa.com ", PLATFORM_OWNER_CODE: "codigo-do-dono-123" };
const person = (viewerEmail: string) => ({ publicDemo: false, viewerEmail, emailVerified: true });

test("o e-mail na lista é dono, sem diferenciar maiúsculas nem espaços", () => {
  assert.equal(isPlatformOwner(person("dono@plataforma.com.br"), env), true);
  assert.equal(isPlatformOwner(person("OUTRA@pessoa.com"), env), true);
});

test("quem não está na lista, ou não tem e-mail, não é dono", () => {
  assert.equal(isPlatformOwner(person("lojista@loja.com"), env), false);
  assert.equal(isPlatformOwner(person(""), env), false);
  assert.equal(isPlatformOwner(person("dono@plataforma.com.br"), {}), false);
});

test("a demonstração pública nunca é dona", () => {
  assert.equal(isPlatformOwner({ publicDemo: true, viewerEmail: "dono@plataforma.com.br", emailVerified: true }, env), false);
});

test("conta com e-mail de dono só nasce com o código certo", () => {
  assert.equal(ownerCodeOk("lojista@loja.com", "", env), true);
  assert.equal(ownerCodeOk("dono@plataforma.com.br", "", env), false);
  assert.equal(ownerCodeOk("dono@plataforma.com.br", "errado", env), false);
  assert.equal(ownerCodeOk("Dono@Plataforma.com.br", "codigo-do-dono-123", env), true);
  assert.equal(ownerCodeOk("dono@plataforma.com.br", "curto", { PLATFORM_OWNER_EMAILS: "dono@plataforma.com.br", PLATFORM_OWNER_CODE: "curto" }), false);
});

test("e-mail da lista sem confirmação não é dono: quem cadastrou o e-mail antes do dono não controla a plataforma", () => {
  assert.equal(isPlatformOwner({ publicDemo: false, viewerEmail: "dono@plataforma.com.br", emailVerified: false }, env), false);
});
