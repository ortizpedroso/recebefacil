// Prontidão de produção: confere a configuração sem nunca devolver valor de segredo.
// Cada item diz só o nome da variável e o que falta, em português simples.
export type ReadinessItem = { name: string; ok: boolean; detail: string };
export type ReadinessReport = { ok: boolean; items: ReadinessItem[] };

type Env = Record<string, string | undefined>;

const present = (env: Env, name: string) => Boolean(env[name]?.trim());
const isHttpsUrl = (value?: string) => {
  try { return new URL(value ?? "").protocol === "https:"; } catch { return false; }
};
const placeholder = (value?: string) => /troque|exemplo|seudominio|seusite|changeme/i.test(value ?? "");

export function productionReadiness(env: Env): ReadinessReport {
  const items: ReadinessItem[] = [];
  const add = (name: string, ok: boolean, detail: string) => items.push({ name, ok, detail });

  add("DATABASE_URL", present(env, "DATABASE_URL") && !placeholder(env.DATABASE_URL),
    present(env, "DATABASE_URL") ? "Postgres configurado." : "Obrigatória em produção: sem ela o app não usa o Postgres.");
  add("RECEBEFACIL_SECRET", (env.RECEBEFACIL_SECRET?.trim().length ?? 0) >= 32 && !placeholder(env.RECEBEFACIL_SECRET),
    "Precisa ter pelo menos 32 caracteres; assina links e cifra credenciais. Guarde fora da VPS.");
  add("APP_ORIGIN", isHttpsUrl(env.APP_ORIGIN) && !placeholder(env.APP_ORIGIN),
    "Origem pública em HTTPS, usada em links de e-mail e webhook.");
  add("PLATFORM_OWNER_EMAILS", present(env, "PLATFORM_OWNER_EMAILS"), "Quem pode abrir a página Plataforma.");
  add("PLATFORM_OWNER_CODE", (env.PLATFORM_OWNER_CODE?.trim().length ?? 0) >= 12,
    "Código do dono com pelo menos 12 caracteres.");

  const smtp = ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"].filter((name) => present(env, name));
  add("SMTP próprio", smtp.length === 0 || smtp.length === 3,
    smtp.length === 0
      ? "Sem SMTP no ambiente: vale a configuração cifrada da tela Plataforma (confira o e-mail de teste)."
      : smtp.length === 3
        ? "SMTP completo no ambiente. Confirme SPF, DKIM e DMARC do domínio de disparo."
        : `SMTP parcial no ambiente (faltam ${3 - smtp.length}): complete ou remova tudo para valer a tela Plataforma.`);

  add("ALERT_WEBHOOK_URL", !present(env, "ALERT_WEBHOOK_URL") || isHttpsUrl(env.ALERT_WEBHOOK_URL),
    present(env, "ALERT_WEBHOOK_URL")
      ? "Alertas de fila/erro vão para o webhook configurado."
      : "Sem webhook de alerta: o aviso fica só no log e na resposta do cron. Recomendado configurar.");

  return { ok: items.every((item) => item.ok), items };
}
