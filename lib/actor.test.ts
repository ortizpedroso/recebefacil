import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { actorMember } from "./actor";
import { members } from "./schema";
import { addOrganization, testDatabase } from "./test-support";

// F2: sem linha de membro ativa o ator nunca vira administrador (fallback de menor privilégio).
test("sem linha de membro ativa o ator cai em operador sem permissões, nunca em administrador", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  assert.deepEqual(await actorMember(db, org, "fantasma@loja.com"), { role: "operador", permissions: "[]" });

  await db.insert(members).values({ id: randomUUID(), organizationId: org, name: "Bia", email: "bia@loja.com", role: "administrador", permissions: '["saque.solicitar"]', active: false });
  assert.deepEqual(await actorMember(db, org, "bia@loja.com"), { role: "operador", permissions: "[]" }, "linha inativa não conta");

  await db.insert(members).values({ id: randomUUID(), organizationId: org, name: "Ana", email: "ana@loja.com", role: "administrador", permissions: "[]", active: true });
  assert.deepEqual(await actorMember(db, org, "ana@loja.com"), { role: "administrador", permissions: "[]" }, "linha ativa resolve o papel");
});

// A2: o dono é reconhecido pelo vínculo (viewerKey/sub), nunca rebaixado por e-mail trocado ou ausente.
test("o dono resolve para administrador mesmo sem linha de membro casando por e-mail", async () => {
  const db = await testDatabase();
  const org = await addOrganization(db, randomUUID());
  // A linha do dono tem o e-mail antigo (e-mail trocado depois da criação).
  await db.insert(members).values({ id: randomUUID(), organizationId: org, name: "Dono", email: "antigo@loja.com", role: "administrador", permissions: "[]", active: true });
  assert.deepEqual(await actorMember(db, org, "novo@loja.com", true), { role: "administrador", permissions: "[]" }, "dono nunca é rebaixado por e-mail trocado");
  // Identidade sem e-mail.
  assert.deepEqual(await actorMember(db, org, "", true), { role: "administrador", permissions: "[]" }, "dono sem e-mail continua administrador");
  // Um membro não-dono, sem linha ativa casando, continua caindo em operador (achado 2).
  assert.deepEqual(await actorMember(db, org, "novo@loja.com"), { role: "operador", permissions: "[]" });
});
