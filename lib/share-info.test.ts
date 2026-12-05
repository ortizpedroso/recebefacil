process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { parseLogo, saveLogo } from "./logo";
import { loadPayPage, loadProductPage, loadShareInfo, organizationOfTarget, shortCodeOfToken, tokenForShortCode } from "./pay-page";
import { charges, organizations } from "./schema";
import { signToken } from "./secret";
import { chargeLink, readShortCode } from "./short-link";
import { integratedCharge } from "./test-asaas";
import { testDatabase } from "./test-support";

const PNG = readFileSync(new URL("../public/og-recebefacil.png", import.meta.url));

test("o link curto da cobrança abre a mesma página que o link longo e a prévia traz empresa e valor sem nome de cliente", async () => {
  const db = await testDatabase();
  const { org, chargeId } = await integratedCharge(db, "curto");
  await db.update(organizations).set({ tradeName: "Frio Total" }).where(eq(organizations.id, org));

  const link = chargeLink("https://app.exemplo.com", chargeId);
  assert.match(link, /^https:\/\/app\.exemplo\.com\/p\/[A-Za-z0-9_-]{31}$/);
  const token = tokenForShortCode(link.split("/p/")[1]);
  assert.equal(token, signToken(chargeId));

  const longo = await loadPayPage(db, signToken(chargeId));
  const curto = await loadPayPage(db, token!);
  assert.deepEqual(curto, longo);

  const info = await loadShareInfo(db, token!);
  assert.ok(info);
  assert.equal(info.company, "Frio Total");
  assert.match(info.description, /R\$\s?100,00/);
  assert.doesNotMatch(info.description, /Maria/);
  assert.equal(info.hasLogo, false);
  assert.equal(info.code, link.split("/p/")[1]);
});

test("a prévia só aponta para o logo quando a empresa tem um, e a rota de logo acha a empresa pelo código", async () => {
  const db = await testDatabase();
  const { org, chargeId } = await integratedCharge(db, "com-logo");
  const token = signToken(chargeId);
  assert.equal((await loadShareInfo(db, token))?.hasLogo, false);
  assert.equal((await loadPayPage(db, token))?.company.hasLogo, false);

  await saveLogo(db, org, parseLogo(PNG));
  assert.equal((await loadShareInfo(db, token))?.hasLogo, true);
  assert.equal((await loadPayPage(db, token))?.company.hasLogo, true);

  const code = shortCodeOfToken(token);
  assert.ok(code);
  assert.equal(await organizationOfTarget(db, readShortCode(code)!), org);
});

test("cobrança paga ou cancelada muda o texto da prévia e token inválido não devolve nada", async () => {
  const db = await testDatabase();
  const { chargeId } = await integratedCharge(db, "estados");
  const token = signToken(chargeId);

  await db.update(charges).set({ paidCents: 10_000, status: "paga" }).where(eq(charges.id, chargeId));
  assert.match((await loadShareInfo(db, token))!.description, /recebido/i);

  await db.update(charges).set({ status: "cancelada" }).where(eq(charges.id, chargeId));
  assert.match((await loadShareInfo(db, token))!.description, /cancelada/i);

  assert.equal(await loadShareInfo(db, "lixo.lixo"), null);
  assert.equal(tokenForShortCode("lixo"), null);
  assert.equal(await loadProductPage(db, token), null);
});
