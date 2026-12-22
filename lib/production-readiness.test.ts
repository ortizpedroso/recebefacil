import assert from "node:assert/strict";
import test from "node:test";
import { productionReadiness } from "./production-readiness";

const good = {
  DATABASE_URL: "postgres://u:p@db:5432/recebefacil",
  RECEBEFACIL_SECRET: "x".repeat(40),
  APP_ORIGIN: "https://recebefacil.empresa.com.br",
  PLATFORM_OWNER_EMAILS: "dono@empresa.com.br",
  PLATFORM_OWNER_CODE: "codigo-longo-123",
};

test("configuração completa passa e não vaza segredo", () => {
  const report = productionReadiness(good);
  assert.equal(report.ok, true);
  assert.ok(!JSON.stringify(report).includes(good.RECEBEFACIL_SECRET));
  assert.ok(!JSON.stringify(report).includes("postgres://"));
});

test("faltando o essencial, reprova nomeando a variável", () => {
  const report = productionReadiness({});
  assert.equal(report.ok, false);
  assert.ok(report.items.some((i) => i.name === "DATABASE_URL" && !i.ok));
  assert.ok(report.items.some((i) => i.name === "APP_ORIGIN" && !i.ok));
});

test("SMTP parcial reprova; SMTP ausente vale a tela Plataforma", () => {
  assert.equal(productionReadiness({ ...good, SMTP_HOST: "smtp.hostinger.com" }).ok, false);
  assert.equal(productionReadiness(good).ok, true);
  assert.equal(productionReadiness({ ...good, SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASSWORD: "p" }).ok, true);
});

test("origem sem HTTPS e segredo curto reprovam", () => {
  assert.equal(productionReadiness({ ...good, APP_ORIGIN: "http://x.com.br" }).ok, false);
  assert.equal(productionReadiness({ ...good, RECEBEFACIL_SECRET: "curto" }).ok, false);
});
