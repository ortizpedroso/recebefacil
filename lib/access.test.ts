import assert from "node:assert/strict";
import test from "node:test";
import { allowedInDemo, can, canMember, grantablePermissions, isGrantable, parsePermissions, permissions } from "./access";

test("o papel limita a ação", () => {
  assert.equal(can("administrador", "equipe.convidar"), true);
  assert.equal(can("vendedor", "vendas.criar"), true);
  assert.equal(can("operador", "pagamentos.estornar"), false);
  assert.equal(can("financeiro", "fiscal.emitir"), true);
  assert.equal(can("vendedor", "assinatura.gerir"), false);
  assert.equal(can("vendedor", "vendas.editar"), true);
  assert.equal(can("operador", "vendas.editar"), false);
  assert.equal(can("vendedor", "vendas.excluir"), true);
  assert.equal(can("operador", "vendas.excluir"), false);
  assert.equal(can("financeiro", "cobrancas.gravar"), true);
  assert.equal(can("operador", "cobrancas.gravar"), false);
  assert.equal(can("vendedor", "cobrancas.gravar"), false);
  assert.equal(can("administrador", "saque.solicitar"), true);
  assert.equal(can("financeiro", "saque.solicitar"), false);
});

test("a demonstração pública não muda o que o cliente final vê", () => {
  assert.equal(allowedInDemo("empresa.gravar"), false);
  assert.equal(allowedInDemo("equipe.convidar"), false);
  assert.equal(allowedInDemo("mensagens.enviar"), false);
  assert.equal(allowedInDemo("saque.solicitar"), false);
  assert.equal(allowedInDemo("vendas.criar"), true);
  assert.equal(allowedInDemo("demo.resetar"), true);
});

test("fazer recibo vem por padrão para administrador e vendedor, não para financeiro e operador", () => {
  assert.equal(can("administrador", "recibos.criar"), true);
  assert.equal(can("vendedor", "recibos.criar"), true);
  assert.equal(can("financeiro", "recibos.criar"), false);
  assert.equal(can("operador", "recibos.criar"), false);
  assert.equal(allowedInDemo("recibos.criar"), true);
});

test("parsePermissions devolve sempre uma lista de textos", () => {
  assert.deepEqual(parsePermissions(`["recibos.criar"]`), ["recibos.criar"]);
  assert.deepEqual(parsePermissions(`["recibos.criar","recibos.criar"]`), ["recibos.criar"]);
  assert.deepEqual(parsePermissions(`["a", 1, null, {}]`), ["a"]);
  for (const bad of [undefined, null, "", "[]", "{", "null", `"recibos.criar"`, `{"a":1}`, "123"]) {
    assert.deepEqual(parsePermissions(bad), [], String(bad));
  }
});

test("a permissão extra do membro soma ao papel, sem mudar o papel", () => {
  const extra = JSON.stringify(["recibos.criar"]);
  assert.equal(canMember({ role: "financeiro", permissions: "[]" }, "recibos.criar"), false);
  assert.equal(canMember({ role: "financeiro", permissions: extra }, "recibos.criar"), true);
  assert.equal(canMember({ role: "operador", permissions: extra }, "recibos.criar"), true);
  assert.equal(canMember({ role: "operador", permissions: extra }, "fiscal.emitir"), false);
  assert.equal(canMember({ role: "vendedor", permissions: "[]" }, "recibos.criar"), true);
  assert.equal(canMember({ role: "administrador" }, "recibos.criar"), true);
  assert.equal(canMember({ role: "papel-que-nao-existe", permissions: extra }, "recibos.criar"), true);
  assert.equal(canMember({ role: "papel-que-nao-existe", permissions: "lixo" }, "recibos.criar"), false);
});

test("a lista de permissões que o administrador pode dar é completa e com rótulo em português", () => {
  assert.deepEqual([...grantablePermissions.map((item) => item.value)].sort(), [...permissions].sort(), "uma entrada por permissão");
  assert.equal(new Set(grantablePermissions.map((item) => item.value)).size, permissions.length, "sem repetição");
  for (const item of grantablePermissions) assert.ok(item.label.trim().length > 2, item.value);
  const label = (value: string) => grantablePermissions.find((item) => item.value === value)?.label;
  assert.equal(label("recibos.criar"), "Fazer recibo");
  assert.equal(label("equipe.convidar"), "Gerenciar equipe");
  assert.equal(label("clientes.dados"), "Ver dados dos clientes");
  assert.equal(label("pagamentos.estornar"), "Estornar pagamentos");
});

test("isGrantable aceita toda permissão conhecida e recusa o resto", () => {
  for (const value of permissions) assert.equal(isGrantable(value), true, value);
  for (const value of ["*", "", "admin", "recibos.apagar", "RECIBOS.CRIAR"]) assert.equal(isGrantable(value), false, value);
});