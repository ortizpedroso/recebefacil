import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { confirmEmail, createEmailVerification, createUser } from "./auth";
import { members } from "./schema";
import { addClient, addOrganization, testDatabase } from "./test-support";
import { organizationFor } from "./tenant";

async function invitedSetup() {
  const db = await testDatabase();
  const shop = await addOrganization(db, randomUUID());
  await db.insert(members).values({ id: randomUUID(), organizationId: shop, name: "Bruno", email: "Bruno@Loja.com", role: "vendedor", active: true });
  return { db, shop };
}

test("o convidado só entra na empresa que o convidou depois de confirmar o e-mail", async () => {
  const { db, shop } = await invitedSetup();
  const bruno = await createUser(db, { name: "Bruno", email: "bruno@loja.com", password: "senha-segura-1" });
  const first = await organizationFor(db, bruno);
  assert.notEqual(first.org.id, shop, "sem confirmar, quem cadastrou o e-mail não entra na empresa");
  assert.equal(first.owner, true);

  const link = await createEmailVerification(db, bruno, "https://app.test");
  const verified = await confirmEmail(db, new URL(link).searchParams.get("token") ?? "");
  assert.equal(verified.emailVerified, true);
  const after = await organizationFor(db, verified);
  assert.deepEqual([after.org.id, after.owner], [shop, false], "confirmado, a empresa vazia dele cede ao convite");
});

test("quem já usa a própria empresa continua nela mesmo convidado", async () => {
  const { db, shop } = await invitedSetup();
  const bruno = await createUser(db, { name: "Bruno", email: "bruno@loja.com", password: "senha-segura-1", verified: true });
  const own = await organizationFor(db, { ...bruno, emailVerified: false });
  await addClient(db, own.org.id, "Cliente do Bruno");
  const now = await organizationFor(db, bruno);
  assert.equal(now.org.id, own.org.id);
  assert.notEqual(now.org.id, shop);
});

test("o link de confirmação vale uma vez", async () => {
  const { db } = await invitedSetup();
  const ana = await createUser(db, { name: "Ana", email: "ana@loja.com", password: "senha-segura-1" });
  const token = new URL(await createEmailVerification(db, ana, "https://app.test")).searchParams.get("token") ?? "";
  await confirmEmail(db, token);
  await assert.rejects(confirmEmail(db, token), /expirou ou já foi usado/);
});
