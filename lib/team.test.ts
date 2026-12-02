import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { members } from "./schema";
import { grantablePermissions, parsePermissions } from "./access";
import { inviteMember, removeMember, requireExtraPermissions, serializePermissions, updateMember, type Actor } from "./team";
import { addOrganization, testDatabase } from "./test-support";

const admin = (email = "admin@loja.com"): Actor => ({ email, role: "administrador", permissions: "[]" });

async function team() {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  const add = async (name: string, email: string, role: string) => {
    const id = randomUUID();
    await db.insert(members).values({ id, organizationId: org, name, email, role, active: true });
    return id;
  };
  const ana = await add("Ana", "ana@loja.com", "administrador");
  const bruno = await add("Bruno", "bruno@loja.com", "vendedor");
  const list = async () => db.select().from(members).where(eq(members.organizationId, org));
  return { db, org, ana, bruno, list };
}

test("editar muda nome, e-mail e papel", async () => {
  const { db, org, bruno, list } = await team();
  await updateMember(db, org, admin(), bruno, { name: "Bruno Lima", email: "BRUNO.LIMA@loja.com", role: "financeiro" });
  const row = (await list()).find((member) => member.id === bruno);
  assert.deepEqual([row?.name, row?.email, row?.role], ["Bruno Lima", "bruno.lima@loja.com", "financeiro"]);
});

test("editar recusa e-mail repetido e tirar o último administrador", async () => {
  const { db, org, ana, bruno } = await team();
  await assert.rejects(updateMember(db, org, admin(), bruno, { name: "Bruno", email: "ana@loja.com", role: "vendedor" }), /mesmo e-mail|este e-mail/);
  await assert.rejects(updateMember(db, org, admin(), ana, { name: "Ana", email: "ana@loja.com", role: "vendedor" }), /administrador/);
});

test("excluir tira a pessoa, mas não a si mesmo nem o último administrador", async () => {
  const { db, org, ana, bruno, list } = await team();
  await assert.rejects(removeMember(db, org, admin("ana@loja.com"), ana), /si mesmo/);
  await assert.rejects(removeMember(db, org, admin("outra@loja.com"), ana), /administrador/);
  await removeMember(db, org, admin("ana@loja.com"), bruno);
  assert.deepEqual((await list()).map((member) => member.name), ["Ana"]);
});

test("excluir ou editar alguém de outra empresa não acha a pessoa", async () => {
  const { db, bruno } = await team();
  const other = await addOrganization(db, randomUUID());
  await assert.rejects(removeMember(db, other, admin(), bruno), /não encontrada/);
  await assert.rejects(updateMember(db, other, admin(), bruno, { name: "X Y", email: "x@y.com", role: "vendedor" }), /não encontrada/);
});

test("as permissões extras nascem vazias, são gravadas na edição e sobrevivem a uma edição sem a lista", async () => {
  const { db, org, bruno, list } = await team();
  const get = async () => (await list()).find((member) => member.id === bruno);
  assert.equal((await get())?.permissions, "[]");
  await updateMember(db, org, admin(), bruno, { name: "Bruno", email: "bruno@loja.com", role: "financeiro", permissions: ["recibos.criar"] });
  assert.deepEqual(parsePermissions((await get())?.permissions), ["recibos.criar"]);
  await updateMember(db, org, admin(), bruno, { name: "Bruno Lima", email: "bruno@loja.com", role: "operador" });
  assert.deepEqual(parsePermissions((await get())?.permissions), ["recibos.criar"], "editar sem a lista não apaga as extras");
  await updateMember(db, org, admin(), bruno, { name: "Bruno Lima", email: "bruno@loja.com", role: "operador", permissions: ["vendas.cancelar", "equipe.convidar", "vendas.cancelar"] });
  assert.deepEqual(parsePermissions((await get())?.permissions), ["vendas.cancelar", "equipe.convidar"], "aceita qualquer permissão da lista, sem repetir");
});

test("editar exige ao menos uma permissão extra quando a lista é enviada", async () => {
  const { db, org, bruno, list } = await team();
  await updateMember(db, org, admin(), bruno, { name: "Bruno", email: "bruno@loja.com", role: "vendedor", permissions: ["recibos.criar"] });
  await assert.rejects(updateMember(db, org, admin(), bruno, { name: "Bruno", email: "bruno@loja.com", role: "vendedor", permissions: [] }), /pelo menos uma permissão extra/);
  assert.equal((await list()).find((member) => member.id === bruno)?.permissions, '["recibos.criar"]', "a recusa não apaga as extras");
});

test("serializePermissions aceita toda a lista, recusa texto desconhecido e requireExtraPermissions recusa vazio", () => {
  assert.deepEqual(JSON.parse(serializePermissions(grantablePermissions.map((item) => item.value))), grantablePermissions.map((item) => item.value));
  assert.equal(serializePermissions(undefined), "[]");
  for (const bad of [["recibos.apagar"], ["*"], [""], "recibos.criar", [1], ["recibos.criar", "x"]]) assert.throws(() => serializePermissions(bad), /Permissão extra inválida/);
  assert.throws(() => requireExtraPermissions(serializePermissions([])), /pelo menos uma permissão extra/);
  assert.equal(requireExtraPermissions(serializePermissions(["saque.solicitar"])), '["saque.solicitar"]');
});

test("editar recusa permissão extra fora da lista que o administrador pode dar", async () => {
  const { db, org, bruno, list } = await team();
  await assert.rejects(updateMember(db, org, admin(), bruno, { name: "Bruno", email: "bruno@loja.com", role: "vendedor", permissions: ["equipe.demitir"] }), /Permissão extra inválida/);
  assert.equal((await list()).find((member) => member.id === bruno)?.permissions, "[]");
});

// F1: ninguém edita o próprio registro (papel, e-mail ou extras).
test("membro não se auto-concede permissão nem muda o próprio papel", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  const id = randomUUID();
  await db.insert(members).values({ id, organizationId: org, name: "Camila", email: "camila@loja.com", role: "operador", permissions: '["equipe.convidar"]', active: true });
  const camila: Actor = { email: "camila@loja.com", role: "operador", permissions: '["equipe.convidar"]' };
  await assert.rejects(updateMember(db, org, camila, id, { name: "Camila", email: "camila@loja.com", role: "operador", permissions: ["equipe.convidar", "saque.solicitar"] }), /próprio/);
  await assert.rejects(updateMember(db, org, camila, id, { name: "Camila", email: "camila@loja.com", role: "administrador", permissions: ["equipe.convidar"] }), /próprio/);
  await assert.rejects(updateMember(db, org, camila, id, { name: "Camila", email: "outra@loja.com", role: "operador", permissions: ["equipe.convidar"] }), /próprio/);
  const [row] = await db.select().from(members).where(eq(members.id, id));
  assert.equal(row.role, "operador");
  assert.deepEqual(parsePermissions(row.permissions), ["equipe.convidar"]);
});

// F1: ninguém concede papel nem permissão que não tem.
test("membro não concede papel nem permissão que não tem", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  const camila: Actor = { email: "camila@loja.com", role: "operador", permissions: '["equipe.convidar"]' };
  await assert.rejects(inviteMember(db, org, camila, { name: "Mallory", email: "mallory@loja.com", role: "administrador", permissions: ["saque.solicitar"] }), /não pode conceder este papel/);
  await assert.rejects(inviteMember(db, org, camila, { name: "Mallory", email: "mallory@loja.com", role: "operador", permissions: ["saque.solicitar"] }), /não pode conceder esta permissão/);
  assert.equal((await db.select().from(members).where(eq(members.organizationId, org))).length, 0);
});

// F4: o convite valida como a edição (e-mail, duplicata case-insensitive e limites).
test("convite usa a mesma validação da edição", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  const actor = admin("dono@loja.com");
  await inviteMember(db, org, actor, { name: "Bia", email: "bia@loja.com", role: "vendedor", permissions: ["recibos.criar"] });
  await assert.rejects(inviteMember(db, org, actor, { name: "Bia 2", email: "BIA@loja.com", role: "operador", permissions: ["suporte.abrir"] }), /Já existe alguém na equipe com este e-mail/);
  await assert.rejects(inviteMember(db, org, actor, { name: "Fulano", email: "a@b", role: "operador", permissions: ["suporte.abrir"] }), /e-mail válido/);
  await assert.rejects(inviteMember(db, org, actor, { name: "Fulano", email: "a@@b.com", role: "operador", permissions: ["suporte.abrir"] }), /e-mail válido/);
  await inviteMember(db, org, actor, { name: "N".repeat(5000), email: "longo@loja.com", role: "operador", permissions: ["suporte.abrir"] });
  const [row] = await db.select().from(members).where(eq(members.email, "longo@loja.com"));
  assert.equal(row.name.length, 120);
  assert.equal(row.email.length <= 200, true);
});

// F6: dois rebaixamentos simultâneos não zeram os administradores.
test("dois rebaixamentos simultâneos não zeram os administradores", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  await db.insert(members).values([
    { id: "a", organizationId: org, name: "Ana Admin", email: "ana@loja.com", role: "administrador", active: true },
    { id: "b", organizationId: org, name: "Bia Admin", email: "bia@loja.com", role: "administrador", active: true },
  ]);
  const actor = admin("root@loja.com");
  await Promise.allSettled([
    updateMember(db, org, actor, "a", { name: "Ana Admin", email: "ana@loja.com", role: "operador" }),
    updateMember(db, org, actor, "b", { name: "Bia Admin", email: "bia@loja.com", role: "operador" }),
  ]);
  const rows = await db.select().from(members).where(eq(members.organizationId, org));
  assert.ok(rows.filter((member) => member.role === "administrador").length >= 1, "pelo menos um administrador sobrevive");
});

// M1: um operador com "equipe.convidar" não rebaixa nem exclui alguém de nível superior.
test("operador com equipe.convidar não rebaixa nem exclui um administrador", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  await db.insert(members).values([
    { id: "op", organizationId: org, name: "Op", email: "op@loja.com", role: "operador", permissions: '["equipe.convidar"]', active: true },
    { id: "adm", organizationId: org, name: "Dono", email: "dono@loja.com", role: "administrador", permissions: "[]", active: true },
    { id: "adm2", organizationId: org, name: "Dono2", email: "dono2@loja.com", role: "administrador", permissions: "[]", active: true },
  ]);
  const op: Actor = { email: "op@loja.com", role: "operador", permissions: '["equipe.convidar"]' };
  await assert.rejects(updateMember(db, org, op, "adm", { name: "Dono", email: "dono@loja.com", role: "operador", permissions: ["equipe.convidar"] }), /mais acesso/);
  await assert.rejects(removeMember(db, org, op, "adm"), /mais acesso/);
  const rows = await db.select().from(members).where(eq(members.organizationId, org));
  assert.equal(rows.find((row) => row.id === "adm")?.role, "administrador", "o administrador não é rebaixado nem excluído");
});

// B4: o administrador consegue editar o próprio nome mesmo quando a tela manda permissions igual à atual.
test("o administrador edita o próprio nome quando permissions vem igual à atual (inclusive vazia)", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  const id = randomUUID();
  await db.insert(members).values({ id, organizationId: org, name: "Dono", email: "dono@loja.com", role: "administrador", permissions: "[]", active: true });
  const dono: Actor = { email: "dono@loja.com", role: "administrador", permissions: "[]" };
  await updateMember(db, org, dono, id, { name: "Dono Novo", email: "dono@loja.com", role: "administrador", permissions: [] });
  const [row] = await db.select().from(members).where(eq(members.id, id));
  assert.equal(row.name, "Dono Novo");
  assert.equal(row.role, "administrador");
});
