process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { linkPayable } from "./pay-page";
import { organizations, subscriptions } from "./schema";
import { configurePlatform, integratedCharge } from "./test-asaas";
import { testDatabase } from "./test-support";

const orgRow = async (db: Awaited<ReturnType<typeof testDatabase>>, id: string) => (await db.select().from(organizations).where(eq(organizations.id, id)))[0];

test("o link tem como pagar com chave Pix ou com o Integrado ativo, e não tem sem nenhum dos dois", async () => {
  const db = await testDatabase();
  await configurePlatform(db);
  const { org: semNada } = await integratedCharge(db, "sem-nada", { integrated: false });
  assert.equal(await linkPayable(db, await orgRow(db, semNada)), false, "Gestão sem chave Pix");

  await db.update(organizations).set({ pixKey: "pix@loja.com" }).where(eq(organizations.id, semNada));
  assert.equal(await linkPayable(db, await orgRow(db, semNada)), true, "Gestão com chave Pix");

  const { org: integrado } = await integratedCharge(db, "integrado");
  assert.equal(await linkPayable(db, await orgRow(db, integrado)), true, "Integrado em dia");

  await db.update(subscriptions).set({ planCode: "gestao" }).where(eq(subscriptions.organizationId, integrado));
  assert.equal(await linkPayable(db, await orgRow(db, integrado)), false, "Integrado escolhido mas plano Gestão e sem chave Pix");
});
