process.env.RECEBEFACIL_SECRET ??= "segredo-de-teste-com-mais-de-32-caracteres";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { eq } from "drizzle-orm";
import { ACCOUNT_STATUS_EVENTS, createAsaasClient } from "./asaas";
import { handleAsaasWebhook, WEBHOOK_EVENTS_TO_ENABLE } from "./asaas-webhook";
import { decryptSecret } from "./crypto";
import { loadPlatformSettings } from "./platform-settings";
import { organizations, subscriptions } from "./schema";
import {
  baasConfigFrom,
  baasEnabled,
  loadSubaccountDocuments,
  openSubaccount,
  parseSubaccountForm,
  statusFromAccountEvent,
  withBaasPayload,
  type BaasConfig,
} from "./subaccount";
import { configurePlatform, fakeAsaas, VALID_CPF, webhookRequest } from "./test-asaas";
import { addOrganization, testDatabase } from "./test-support";

const FORM = {
  document: VALID_CPF,
  name: "Maria Souza",
  email: "maria@loja.com",
  birthDate: "1990-05-10",
  phone: "(92) 98888-1234",
  income: "5.000,00",
  zip: "69000-000",
  street: "Rua das Flores",
  number: "100",
  district: "Centro",
};
const PJ_FORM = { ...FORM, document: "34.567.890/0001-30", name: "Loja LTDA", birthDate: "", companyType: "LIMITED", taxRegime: "NATIONAL_SIMPLE" };
const BAAS: BaasConfig = {
  webhookUrl: "https://app.exemplo.com.br/api/webhooks/asaas",
  webhookToken: "token-de-webhook-com-mais-de-32-caracteres",
  webhookEmail: "dono@exemplo.com.br",
};

async function setup() {
  const db = await testDatabase();
  const token = await configurePlatform(db);
  const org = await addOrganization(db, randomUUID());
  await db.insert(subscriptions).values({ id: `sub-${org}`, organizationId: org, planCode: "integrado", status: "ativa", trialEndsOn: "2026-01-01", periodEndsOn: "2099-01-01" });
  const asaas = fakeAsaas();
  const row = async () => (await db.select().from(organizations).where(eq(organizations.id, org)))[0];
  return { db, org, asaas, row, token };
}

test("formulário PJ leva taxRegime e loginEmail; PF não leva taxRegime e MEI deriva o regime", () => {
  const company = { name: "Loja", email: "loja@x.com" };
  const pj = parseSubaccountForm(PJ_FORM, company);
  assert.equal(pj.taxRegime, "NATIONAL_SIMPLE");
  assert.equal(pj.loginEmail, "maria@loja.com", "sem loginEmail próprio, vale o e-mail da conta");
  assert.equal(parseSubaccountForm({ ...PJ_FORM, loginEmail: "login@loja.com" }, company).loginEmail, "login@loja.com");
  assert.throws(() => parseSubaccountForm({ ...PJ_FORM, taxRegime: "LUCRO_X" }, company), /regime tributário/);
  assert.throws(() => parseSubaccountForm({ ...PJ_FORM, loginEmail: "sem-arroba" }, company), /e-mail de login/);
  const mei = parseSubaccountForm({ ...PJ_FORM, companyType: "MEI", taxRegime: "" }, company);
  assert.equal(mei.taxRegime, "MEI");
  const limitadaSemRegime = parseSubaccountForm({ ...PJ_FORM, taxRegime: "" }, company);
  assert.equal(limitadaSemRegime.taxRegime, undefined, "sem escolha, não chuta regime");
  const pf = parseSubaccountForm({ ...FORM, taxRegime: "MEI" }, company);
  assert.equal(pf.taxRegime, undefined, "taxRegime é só para CNPJ");
  assert.equal(pf.companyType, undefined);
});

test("payload BaaS: webhook só de situação cadastral e chave de menor privilégio", () => {
  const input = parseSubaccountForm(PJ_FORM, { name: "Loja", email: "loja@x.com" });
  const payload = withBaasPayload(input, BAAS);
  assert.deepEqual(payload.webhooks, [
    {
      name: "RecebeFácil - situação da conta",
      url: BAAS.webhookUrl,
      email: BAAS.webhookEmail,
      sendType: "SEQUENTIALLY",
      interrupted: false,
      enabled: true,
      apiVersion: 3,
      authToken: BAAS.webhookToken,
      events: [...ACCOUNT_STATUS_EVENTS],
    },
  ]);
  assert.ok(payload.webhooks?.[0].events.includes("ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED"));
  assert.ok(!payload.webhooks?.[0].events.some((event) => event.startsWith("PAYMENT_")), "pagamento continua no webhook da conta da plataforma");
  assert.deepEqual(payload.accessTokenConfig, {
    name: "RecebeFácil",
    permissions: [
      { name: "ACCOUNT_INFO", scope: "READ" },
      { name: "ACCOUNT_DOCUMENT", scope: "READ_WRITE" },
      { name: "FINANCIAL_TRANSACTION", scope: "READ" },
      { name: "TRANSFER", scope: "READ_WRITE" },
    ],
  });
  assert.equal(payload.taxRegime, "NATIONAL_SIMPLE");
  assert.equal(input.webhooks, undefined, "o payload original não é alterado");
});

test("flag BaaS desligada por padrão e configuração incompleta falha fechada", async () => {
  assert.equal(baasEnabled({}), false);
  assert.equal(baasEnabled({ ASAAS_BAAS_ENABLED: "0" }), false);
  assert.equal(baasEnabled({ ASAAS_BAAS_ENABLED: "1" }), true);
  const { db } = await setup();
  const settings = await loadPlatformSettings(db);
  assert.throws(() => baasConfigFrom(settings, {}), /APP_ORIGIN.*PLATFORM_OWNER_EMAILS|falta configurar/);
  const config = baasConfigFrom(settings, { APP_ORIGIN: "https://app.exemplo.com.br/", PLATFORM_OWNER_EMAILS: "dono@exemplo.com.br, outro@exemplo.com.br" });
  assert.equal(config.webhookUrl, "https://app.exemplo.com.br/api/webhooks/asaas");
  assert.equal(config.webhookEmail, "dono@exemplo.com.br");
  assert.ok(config.webhookToken.length >= 32, "token vem da tela Plataforma, decifrado só aqui");
});

test("sem BaaS, a abertura segue igual: sem webhooks nem accessTokenConfig no POST /accounts", async () => {
  const { db, org, asaas } = await setup();
  await openSubaccount(db, org, PJ_FORM, asaas.fetch);
  const sent = asaas.callsTo("POST", /^\/accounts$/)[0];
  assert.equal(sent.body?.webhooks, undefined);
  assert.equal(sent.body?.accessTokenConfig, undefined);
  assert.equal(sent.body?.taxRegime, "NATIONAL_SIMPLE");
  assert.equal(sent.body?.loginEmail, "maria@loja.com");
  assert.equal(sent.body?.incomeValue, 5000);
});

test("com BaaS, a subconta nasce com webhook e chave restrita no mesmo POST", async () => {
  const { db, org, asaas, row } = await setup();
  await openSubaccount(db, org, PJ_FORM, asaas.fetch, { baas: BAAS });
  const sent = asaas.callsTo("POST", /^\/accounts$/)[0];
  const webhooks = sent.body?.webhooks as { url: string; authToken: string; events: string[] }[];
  assert.equal(webhooks[0].url, BAAS.webhookUrl);
  assert.equal(webhooks[0].authToken, BAAS.webhookToken);
  assert.deepEqual(webhooks[0].events, [...ACCOUNT_STATUS_EVENTS]);
  assert.ok(sent.body?.accessTokenConfig);
  assert.equal((await row()).asaasAccountStatus, "pendente");
});

test("BaaS ligado sem configuração não abre conta nenhuma", async () => {
  const { db, org, asaas, row } = await setup();
  await assert.rejects(openSubaccount(db, org, PJ_FORM, asaas.fetch, { env: { ASAAS_BAAS_ENABLED: "1" } }), /falta configurar/);
  assert.equal(asaas.callsTo("POST", /^\/accounts$/).length, 0, "nenhum POST saiu");
  assert.equal((await row()).asaasAccountId, "");
});

test("cada evento ACCOUNT_STATUS_* cai no status certo", () => {
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED", "PENDING"), "aprovada");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_GENERAL_APPROVAL_REJECTED", null), "reprovada");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_GENERAL_APPROVAL_AWAITING_APPROVAL", null), "em_analise");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_GENERAL_APPROVAL_PENDING", null), "pendente");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_DISABLED", "APPROVED"), "encerrada");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_COMMERCIAL_INFO_EXPIRED", "APPROVED"), "pendente");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_COMMERCIAL_INFO_EXPIRING_SOON", "APPROVED"), null);
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_DISABLE_SCHEDULED", "APPROVED"), null);
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_DOCUMENT_AWAITING_APPROVAL", "PENDING"), "pendente");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_DOCUMENT_APPROVED", "APPROVED"), "aprovada");
  assert.equal(statusFromAccountEvent("ACCOUNT_STATUS_DOCUMENT_PENDING", null), null);
  for (const event of ACCOUNT_STATUS_EVENTS) assert.ok(WEBHOOK_EVENTS_TO_ENABLE.includes(event), event);
});

test("webhook de situação cadastral atualiza a empresa, é idempotente e ignora conta desconhecida", async () => {
  const { db, org, asaas, row, token } = await setup();
  await openSubaccount(db, org, PJ_FORM, asaas.fetch, { baas: BAAS });
  const accountId = (await row()).asaasAccountId;
  const approved = {
    id: "evt_conta_aprovada",
    event: "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED",
    account: { id: accountId, ownerId: null },
    accountStatus: { id: "st_1", commercialInfo: "APPROVED", bankAccountInfo: "APPROVED", documentation: "APPROVED", general: "APPROVED" },
  };
  assert.deepEqual(await (await handleAsaasWebhook(webhookRequest(approved, token), { db })).json(), { status: "ok" });
  assert.equal((await row()).asaasAccountStatus, "aprovada");
  assert.deepEqual(await (await handleAsaasWebhook(webhookRequest(approved, token), { db })).json(), { status: "duplicado" });

  const expiring = { id: "evt_conta_expirando", event: "ACCOUNT_STATUS_COMMERCIAL_INFO_EXPIRING_SOON", account: { id: accountId }, accountStatus: { general: "APPROVED" } };
  await handleAsaasWebhook(webhookRequest(expiring, token), { db });
  assert.equal((await row()).asaasAccountStatus, "aprovada", "aviso de expiração próxima não rebaixa a conta");

  const unknown = { id: "evt_conta_desconhecida", event: "ACCOUNT_STATUS_GENERAL_APPROVAL_APPROVED", account: { id: "acc_outra" }, accountStatus: { general: "APPROVED" } };
  assert.equal((await handleAsaasWebhook(webhookRequest(unknown, token), { db })).status, 200);
  assert.equal((await row()).asaasAccountStatus, "aprovada");

  const disabled = { id: "evt_conta_encerrada", event: "ACCOUNT_STATUS_DISABLED", account: { id: accountId }, accountStatus: { general: "APPROVED" }, additionalInfo: { disableReason: "teste" } };
  await handleAsaasWebhook(webhookRequest(disabled, token), { db });
  assert.equal((await row()).asaasAccountStatus, "encerrada");
});

test("documentos pendentes: onboardingUrl do Asaas vira link, link de fora é descartado", async () => {
  const reply = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;
  const client = createAsaasClient({
    apiKey: "test-key",
    environment: "sandbox",
    fetch: reply({
      object: "list",
      data: [
        { id: "doc_1", status: "PENDING", type: "IDENTIFICATION", description: "Documento e selfie", onboardingUrl: "https://sandbox.asaas.com/onboarding/abc", documents: [] },
        { id: "doc_2", status: "PENDING", type: "CUSTOM", description: "Ata", onboardingUrl: "https://site-estranho.example/enviar" },
        { id: "doc_3", status: "APPROVED", type: "IDENTIFICATION", description: "Ok" },
      ],
    }),
  });
  const documents = await client.getAccountDocuments();
  assert.equal(documents[0].onboardingUrl, "https://sandbox.asaas.com/onboarding/abc");
  assert.equal(documents[1].onboardingUrl, null, "só link do próprio Asaas vira destino");
  assert.equal(documents[2].onboardingUrl, null);

  const bare = createAsaasClient({ apiKey: "test-key", environment: "sandbox", fetch: reply([{ id: "doc_1", status: "PENDING" }]) });
  assert.equal((await bare.getAccountDocuments())[0].id, "doc_1", "lista sem envelope também é lida");
});

test("tela de documentos: pendentes contam e o primeiro onboardingUrl é o próximo passo", async () => {
  const { db, org, asaas, row } = await setup();
  await openSubaccount(db, org, PJ_FORM, asaas.fetch, { baas: BAAS });
  const settings = await loadPlatformSettings(db);
  const key = decryptSecret((await row()).asaasAccountKeyEnc);
  asaas.setAccount(key, {
    documents: [
      { id: "doc_1", status: "APPROVED", type: "IDENTIFICATION", description: "Ok" },
      { id: "doc_2", status: "PENDING", type: "IDENTIFICATION", description: "Selfie", onboardingUrl: "https://sandbox.asaas.com/onboarding/xyz" },
    ],
  });
  const loaded = await loadSubaccountDocuments(await row(), settings, asaas.fetch);
  assert.equal(loaded?.pending, 1);
  assert.equal(loaded?.onboardingUrl, "https://sandbox.asaas.com/onboarding/xyz");
  assert.equal(asaas.callsTo("GET", /^\/myAccount\/documents$/)[0].token, key, "consulta com a chave da subconta");
});
