import { sql } from "drizzle-orm";
import { asaasFeaturesFromEnv } from "./asaas";
import type { DB } from "./db";
import { emailView, smtpConfig } from "./mailer";
import { healthReport, type HealthReport } from "./observability";
import { loadPlatformSettings, platformReady, whatsAppView, type PlatformSettingsRow } from "./platform-settings";
import { productionReadiness } from "./production-readiness";
import { nationalServiceCodes } from "./readiness";
import { storageConfig } from "./storage";
import { baasEnabled } from "./subaccount";

// Status/checklist do dono: estado real de cada conexão, sem valor de segredo.
// "ok" = configurado e respondendo no que dá para conferir daqui;
// "pendente" = falta configuração/liberação externa; "erro" = configurado
// pela metade ou falhando agora. Cada item diz o motivo e a próxima ação.
export type SystemStatus = "ok" | "pendente" | "erro";
export type SystemStatusItem = {
  id: string;
  group: string;
  label: string;
  status: SystemStatus;
  reason: string;
  action: string;
};
export type SystemStatusReport = {
  at: string;
  environment: string;
  readyForProduction: boolean;
  summary: Record<SystemStatus, number>;
  items: SystemStatusItem[];
};

type Env = Record<string, string | undefined>;
const present = (env: Env, name: string) => Boolean(env[name]?.trim());

export function buildSystemStatus(input: {
  env?: Env;
  settings: PlatformSettingsRow;
  dbOk: boolean;
  dbMs?: number;
  health: HealthReport | null;
  now?: Date;
}): SystemStatusReport {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const s = input.settings;
  const items: SystemStatusItem[] = [];
  const add = (item: SystemStatusItem) => items.push(item);

  add({
    id: "app", group: "Sistema", label: "Aplicação (health)",
    status: "ok",
    reason: "A página respondeu; /api/health confere app e banco para o monitor externo.",
    action: "Nenhuma.",
  });
  add({
    id: "banco", group: "Sistema", label: "Conexão com o banco",
    status: input.dbOk ? "ok" : "erro",
    reason: input.dbOk ? `Postgres respondeu${input.dbMs !== undefined ? ` em ${input.dbMs} ms` : ""}.` : "O banco não respondeu à consulta de conferência.",
    action: input.dbOk ? "Nenhuma." : "Conferir container db e DATABASE_URL na VPS.",
  });

  const readiness = productionReadiness(env);
  const failing = readiness.items.filter((i) => !i.ok);
  add({
    id: "ambiente", group: "Sistema", label: "Ambiente de produção",
    status: failing.length === 0 ? "ok" : "erro",
    reason: failing.length === 0
      ? "Variáveis obrigatórias presentes e válidas (valores não são exibidos)."
      : `Reprovou: ${failing.map((i) => i.name).join(", ")}.`,
    action: failing.length === 0 ? "Nenhuma." : failing.map((i) => `${i.name}: ${i.detail}`).join(" "),
  });

  const queue = input.health;
  add({
    id: "fila", group: "Sistema", label: "Fila de eventos (outbox)",
    status: !queue ? "erro" : queue.outbox.morto > 0 ? "erro" : queue.alerts.length > 0 ? "pendente" : "ok",
    reason: !queue
      ? "Não foi possível ler a fila."
      : `${queue.outbox.pendente} pendente(s), ${queue.outbox.processando} processando, ${queue.outbox.morto} morto(s), ${queue.errorsLast24h.total} erro(s) em 24h.${queue.alerts.length ? " " + queue.alerts.map((a) => a.message).join(" ") : ""}`,
    action: !queue || queue.outbox.morto > 0
      ? "Revisar a fila de mortos e o cron na VPS."
      : queue.alerts.length > 0 ? "Acompanhar; se persistir, conferir o cron." : "Nenhuma.",
  });

  const backupAt = env.BACKUP_LAST_AT ? new Date(env.BACKUP_LAST_AT) : null;
  const backupAgeH = backupAt && !Number.isNaN(backupAt.getTime()) ? (now.getTime() - backupAt.getTime()) / 3_600_000 : null;
  add({
    id: "backup", group: "Sistema", label: "Backup do banco",
    status: backupAgeH === null ? "pendente" : backupAgeH <= 36 ? "ok" : "erro",
    reason: backupAgeH === null
      ? "O app não enxerga a pasta de backups da VPS; o serviço backup roda ao lado, fora do container do app."
      : `Último backup informado há ${Math.round(backupAgeH)}h.`,
    action: backupAgeH !== null && backupAgeH <= 36
      ? "Manter cópia fora da VPS."
      : "Na VPS: docker compose restart backup e conferir arquivo de hoje em deploy/backups; manter cópia fora da VPS.",
  });

  const asaasReady = platformReady(s);
  const features = asaasFeaturesFromEnv(env);
  add({
    id: "asaas", group: "Pagamentos", label: "Conexão com o Asaas",
    status: !asaasReady ? "pendente" : s.asaasEnvironment === "sandbox" ? "pendente" : "ok",
    reason: !asaasReady
      ? "Falta chave, carteira ou token de webhook na tela Plataforma."
      : s.asaasEnvironment === "sandbox"
        ? "Configurado em sandbox (testes). Produção ainda não é o ambiente ativo."
        : `Configurado em produção${s.asaasAccountName ? ` (${s.asaasAccountName})` : ""}, com webhook.`,
    action: !asaasReady
      ? "Preencher credenciais na aba Plataforma."
      : s.asaasEnvironment === "sandbox" ? "Trocar para produção só com BaaS liberado e piloto autorizado." : "Nenhuma.",
  });
  add({
    id: "asaas-baas", group: "Pagamentos", label: "Asaas BaaS (subcontas)",
    status: baasEnabled(env) ? "ok" : "pendente",
    reason: baasEnabled(env)
      ? "Criação de subcontas ligada por ASAAS_BAAS_ENABLED."
      : "Desligado: subconta/split aguardam liberação PJ/BaaS com o gerente do Asaas.",
    action: baasEnabled(env) ? "Validar subconta real no piloto." : "Pedir habilitação BaaS e 3DS ao gerente; ligar a flag só depois.",
  });
  add({
    id: "asaas-antecipacao", group: "Pagamentos", label: "Antecipação Asaas",
    status: features.anticipation ? "ok" : "pendente",
    reason: features.anticipation ? "Ligada por configuração." : "Desligada por configuração; lojista recebe no prazo normal.",
    action: features.anticipation ? "Nenhuma." : "Ligar ASAAS_ANTICIPATION_ENABLED quando o custo estiver confirmado.",
  });

  let smtpStatus: SystemStatus = "pendente";
  let smtpReason = "Sem SMTP no ambiente nem na tela Plataforma: e-mail transacional não sai.";
  let smtpAction = "Configurar SMTP próprio e enviar e-mail de teste; conferir SPF, DKIM e DMARC.";
  try {
    const config = smtpConfig(s, env);
    if (config) {
      smtpStatus = "ok";
      smtpReason = `Configurado via ${config.source === "ambiente" ? "ambiente da VPS" : "tela Plataforma"} (${config.host}:${config.port}). Senha não exibida.`;
      smtpAction = "Enviar e-mail de teste de tempos em tempos e manter SPF/DKIM/DMARC.";
    } else if (emailView(s).configured) {
      smtpStatus = "erro";
      smtpReason = "SMTP salvo na Plataforma, mas a senha cifrada não pôde ser lida.";
      smtpAction = "Salvar a senha do e-mail de novo na aba Plataforma.";
    }
  } catch {
    smtpStatus = "erro";
    smtpReason = "SMTP do ambiente parcial ou inválido; não cai para outra caixa em silêncio.";
    smtpAction = "Completar SMTP_HOST, SMTP_PORT, SMTP_USER e SMTP_PASSWORD, ou remover tudo para valer a tela Plataforma.";
  }
  add({ id: "smtp", group: "Comunicação", label: "E-mail (SMTP)", status: smtpStatus, reason: smtpReason, action: smtpAction });

  const waEnv = present(env, "WHATSAPP_ACCESS_TOKEN") && present(env, "WHATSAPP_PHONE_NUMBER_ID");
  const wa = whatsAppView(s);
  const waReady = waEnv || wa.configured;
  const metaParts = [Boolean(s.metaAppId), Boolean(s.metaConfigId), Boolean(s.whatsappAppSecretEnc)];
  add({
    id: "meta-whatsapp", group: "Comunicação", label: "Meta / WhatsApp oficial",
    status: waReady && metaParts.every(Boolean) ? "ok" : "pendente",
    reason: waReady
      ? `Número da plataforma configurado${metaParts.every(Boolean) ? " e cadastro incorporado completo" : ", mas cadastro incorporado da Meta incompleto (app/config/segredo)"}.`
      : "Sem token e número da plataforma; verificação da empresa aguarda CNPJ liberado.",
    action: waReady && metaParts.every(Boolean)
      ? "Manter templates aprovados e token permanente guardado."
      : "Após CNPJ: verificar empresa, número dedicado, templates aprovados e token permanente.",
  });

  const r2Names = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"];
  const r2Present = r2Names.filter((n) => present(env, n));
  add({
    id: "r2", group: "Arquivos", label: "Imagens e arquivos (Cloudflare R2)",
    status: storageConfig(env) ? "ok" : r2Present.length > 0 ? "erro" : "pendente",
    reason: storageConfig(env)
      ? "R2 configurado por ambiente. Esta tela confere configuração, não faz upload de teste."
      : r2Present.length > 0
        ? `R2 parcial: faltam ${r2Names.filter((n) => !present(env, n)).join(", ")}.`
        : "R2 não configurado; imagens seguem guardadas no banco.",
    action: storageConfig(env) ? "Testar upload real no piloto." : "Criar bucket e preencher as variáveis R2 na VPS.",
  });

  const codes = nationalServiceCodes(env);
  const missingCodes = Object.entries(codes).filter(([, v]) => v === "configurar").map(([k]) => k);
  add({
    id: "nfse", group: "Fiscal", label: "NFS-e nacional",
    status: missingCodes.length === 0 && features.invoice ? "ok" : "pendente",
    reason: [
      missingCodes.length ? `Código nacional aguardando contador: ${missingCodes.join(", ")}.` : "Códigos nacionais configurados.",
      features.invoice ? "Emissão pelo parceiro ligada." : "Emissão automática desligada por configuração.",
      "Padrão nacional por API; sem código de prefeitura.",
    ].join(" "),
    action: missingCodes.length === 0 && features.invoice
      ? "Emitir nota de teste no piloto."
      : "Contador confirmar códigos nacionais; ligar ASAAS_INVOICE_ENABLED só com emissão validada.",
  });

  const summary: Record<SystemStatus, number> = { ok: 0, pendente: 0, erro: 0 };
  for (const item of items) summary[item.status] += 1;
  // Como no EventosBR (ready_for_production): só está pronto quando nada
  // crítico falha nem pende. Backup/Meta/NFS-e pendentes não travam o piloto
  // técnico, mas aparecem no checklist até resolver.
  const critical = ["app", "banco", "ambiente", "fila", "asaas", "smtp"];
  const readyForProduction = items.filter((i) => critical.includes(i.id)).every((i) => i.status === "ok");
  return {
    at: now.toISOString(),
    environment: env.NODE_ENV === "production" ? "produção" : env.NODE_ENV || "desenvolvimento",
    readyForProduction, summary, items,
  };
}

export async function systemStatusReport(db: DB, env: Env = process.env, now = new Date()): Promise<SystemStatusReport> {
  const started = Date.now();
  let dbOk = true;
  try {
    await db.execute(sql`select 1`);
  } catch {
    dbOk = false;
  }
  const [settings, health] = await Promise.all([
    loadPlatformSettings(db),
    dbOk ? healthReport(db, now).catch(() => null) : Promise.resolve(null),
  ]);
  return buildSystemStatus({ env, settings, dbOk, dbMs: Date.now() - started, health, now });
}
