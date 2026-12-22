#!/usr/bin/env node
// Preflight de produção: confere o ambiente antes do deploy sem imprimir nenhum segredo.
// Uso na VPS, dentro de deploy/:  node ../scripts/preflight-producao.mjs .env
// Sem arquivo, lê o ambiente do processo. Sai com código 1 se algo obrigatório faltar.
import { readFileSync } from "node:fs";

const env = { ...process.env };
const file = process.argv[2];
if (file) {
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && !line.trimStart().startsWith("#")) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

const present = (name) => Boolean(env[name]?.trim());
const https = (value) => { try { return new URL(value ?? "").protocol === "https:"; } catch { return false; } };
const placeholder = (value) => /troque|exemplo|seudominio|seusite|changeme/i.test(value ?? "");

const checks = [
  ["DATABASE_URL", present("DATABASE_URL") && !placeholder(env.DATABASE_URL), "Postgres de produção"],
  ["RECEBEFACIL_SECRET", (env.RECEBEFACIL_SECRET?.trim().length ?? 0) >= 32, "pelo menos 32 caracteres"],
  ["APP_ORIGIN", https(env.APP_ORIGIN) && !placeholder(env.APP_ORIGIN), "origem pública HTTPS"],
  ["PLATFORM_OWNER_EMAILS", present("PLATFORM_OWNER_EMAILS"), "dono da plataforma"],
  ["PLATFORM_OWNER_CODE", (env.PLATFORM_OWNER_CODE?.trim().length ?? 0) >= 12, "pelo menos 12 caracteres"],
];
const smtp = ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"].filter(present);
checks.push(["SMTP próprio", smtp.length === 0 || smtp.length === 3,
  smtp.length === 0 ? "ausente no ambiente: vale a tela Plataforma" : smtp.length === 3 ? "completo" : "parcial: complete ou remova"]);
checks.push(["ALERT_WEBHOOK_URL", !present("ALERT_WEBHOOK_URL") || https(env.ALERT_WEBHOOK_URL),
  present("ALERT_WEBHOOK_URL") ? "alertas com destino" : "sem destino: alerta só no log (recomendado configurar)"]);

let failed = 0;
for (const [name, ok, detail] of checks) {
  console.log(`${ok ? "OK  " : "FALTA"} ${name} — ${detail}`);
  if (!ok) failed += 1;
}
if (failed) {
  console.error(`\nPreflight reprovou em ${failed} item(ns). Corrija antes do deploy; nenhum segredo foi impresso.`);
  process.exit(1);
}
console.log("\nPreflight aprovado. Nenhum segredo foi impresso.");
