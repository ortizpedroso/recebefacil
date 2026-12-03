import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { authenticate, createSession, createUser, endSession, userFromToken } from "./auth";
import { userSessions } from "./schema";
import { testDatabase } from "./test-support";

const ana = { name: "Ana Souza", email: "Ana@Loja.com ", password: "senha-forte-1" };

test("quem cria conta entra com a mesma senha, sem diferenciar maiúsculas no e-mail", async () => {
  const db = await testDatabase();
  const created = await createUser(db, ana);
  assert.equal(created.email, "ana@loja.com");
  assert.deepEqual(await authenticate(db, "ANA@loja.com", "senha-forte-1"), created);
  assert.equal(await authenticate(db, "ana@loja.com", "senha-errada"), null);
  assert.equal(await authenticate(db, "ninguem@loja.com", "senha-forte-1"), null);
});

test("o mesmo e-mail não abre duas contas", async () => {
  const db = await testDatabase();
  await createUser(db, ana);
  await assert.rejects(createUser(db, { ...ana, email: "ana@LOJA.com" }), /Já existe uma conta/);
});

test("senha curta, e-mail inválido e nome vazio são recusados", async () => {
  const db = await testDatabase();
  await assert.rejects(createUser(db, { ...ana, password: "curta" }), /pelo menos 8/);
  await assert.rejects(createUser(db, { ...ana, email: "ana" }), /e-mail válido/);
  await assert.rejects(createUser(db, { ...ana, name: " " }), /seu nome/);
});

test("a sessão abre com o token, guarda só o hash, vence no prazo e acaba ao sair", async () => {
  const db = await testDatabase();
  const user = await createUser(db, ana);
  const now = new Date("2026-12-01T12:00:00Z");
  const { token } = await createSession(db, user.id, now);
  const [stored] = await db.select().from(userSessions).where(eq(userSessions.userId, user.id));
  assert.notEqual(stored.tokenHash, token, "o banco não guarda o token cru");
  assert.deepEqual(await userFromToken(db, token, now), user);
  assert.equal(await userFromToken(db, token, new Date("2027-01-15T12:00:00Z")), null, "vence em 30 dias");
  assert.equal(await userFromToken(db, "token-inventado", now), null);
  await endSession(db, token);
  assert.equal(await userFromToken(db, token, now), null);
});
