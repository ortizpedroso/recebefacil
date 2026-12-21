// Testes de aceite da FASE 1 (link de produto): REQ-001 a REQ-008 de SPEC.md.
//
// Regra da casa: o valor esperado sai do `criterio` (e das `regras`/`erros`) do REQ, nunca de uma execução do código.
// Quem implementa não edita, apaga nem afrouxa este arquivo.
//
// CONTRATO ASSUMIDO (a spec não nomeia estas funções; os nomes ficam todos aqui para ajustar em um lugar só):
//   lib/pay-link.ts   productPayUrl(db, organizationId, productId, origin): Promise<string>        (REQ-001)
//   lib/pay-buyer.ts  submitBuyerForm(db, BuyerInput, { ip, now? }): Promise<BuyerResult>          (REQ-003, REQ-008)
//   lib/lead.ts       createLead(db, LeadInput, { ip, now? }): Promise<{ ok: true } | { ok: false; error }>  (REQ-007, REQ-008)
//   app/pagar/[token]/page.tsx  já existe: o teste renderiza a página como o Next faz (REQ-002, REQ-007)
//   REQ-004/005/006 usam só o que já existe: startCheckout e handleAsaasWebhook.
// As ações do servidor (app/pagar/[token]/actions.ts) são o invólucro fino: confere permissão/token/IP, chama estas funções com getDb().
//
// Onde a feature ainda não existe, o teste falha com "FEATURE AUSENTE" (módulo ou função que falta) ou na asserção do comportamento.
process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { can } from "./access";
import { NeedsDocumentError, startCheckout } from "./asaas-checkout";
import { asaasKey } from "./asaas-settle";
import { handleAsaasWebhook } from "./asaas-webhook";
import { getDb, type DB } from "./db";
import { DomainError } from "./errors";
import { registerPayment } from "./ledger";
import { cents } from "./money";
import { tokenForShortCode } from "./pay-page";
import { parsePhoto, saveCatalogPhoto } from "./photos";
import { catalogImages, catalogItems, charges, clients, errorEvents, organizations, payments, saleItems, sales, stockMoves, subscriptions } from "./schema";
import { signToken, verifyToken } from "./secret";
import { readShortCode } from "./short-link";
import { chargeRow, configurePlatform, fakeAsaas, integratedCharge, type FakeAsaas } from "./test-asaas";
import { addClient, addOrganization, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

// O banco global (getDb) é o que a página pública lê. Fica numa pasta temporária.
process.env.RECEBEFACIL_DATA = mkdtempSync(join(tmpdir(), "recebefacil-link-"));

const NOW = new Date("2026-11-17T15:00:00Z"); // 17/11/2026 em America/Sao_Paulo
const TODAY = "2026-11-17";
const CPF = "390.533.447-05"; // CPF válido
const CPF_DIGITOS = "39053344705";
const WHATSAPP = "(92) 98888-1111";
const ORIGIN = "https://loja.exemplo.com.br";

// ---------- contrato das funções que ainda não existem ----------
type BuyerInput = { nome: string; whatsapp: string; document: string; catalogItemId: string };
type LeadInput = { nome: string; whatsapp: string; mensagem: string; organizationId: string; catalogItemId: string };
type Ctx = { ip: string; now?: Date };
type BuyerResult = { ok: true; chargeToken: string } | { ok: false; error: string };
type LeadResult = { ok: true } | { ok: false; error: string };
type ProductPayUrl = (db: DB, organizationId: string, productId: string, origin: string) => Promise<string>;
type SubmitBuyerForm = (db: DB, input: BuyerInput, ctx: Ctx) => Promise<BuyerResult>;
type CreateLead = (db: DB, input: LeadInput, ctx: Ctx) => Promise<LeadResult>;

async function seam<T>(module: string, name: string): Promise<T> {
  let loaded: Record<string, unknown>;
  try {
    loaded = (await import(module)) as Record<string, unknown>;
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    if ((code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") && String(message).includes(module.slice(2))) {
      assert.fail(`FEATURE AUSENTE: o módulo lib/${module.slice(2)}.ts não existe.`);
    }
    throw error;
  }
  assert.equal(typeof loaded[name], "function", `FEATURE AUSENTE: lib/${module.slice(2)}.ts não exporta ${name}().`);
  return loaded[name] as T;
}

// ---------- apoio ----------
async function rows<T = Record<string, unknown>>(db: DB, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)).rows as T[];
}

async function countOf(db: DB, table: string, organizationId: string): Promise<number> {
  const [row] = await rows<{ n: number }>(db, sql`select count(*)::int as n from ${sql.identifier(table)} where organization_id = ${organizationId}`);
  return Number(row.n);
}

async function product(db: DB, organizationId: string, overrides: Partial<Parameters<typeof insertCatalog>[2]> = {}) {
  return insertCatalog(db, organizationId, {
    kind: "produto",
    name: "Sérum Facial Vitamina C",
    description: "Hidratação profunda para pele seca",
    category: "cosméticos",
    sku: "",
    priceCents: cents(10_000),
    stockQuantity: 1,
    ...overrides,
  });
}

const stockOf = async (db: DB, productId: string) => (await db.select().from(catalogItems).where(eq(catalogItems.id, productId)))[0].stockQuantity;
const movesOf = (db: DB, organizationId: string) => db.select().from(stockMoves).where(eq(stockMoves.organizationId, organizationId));
const saleOf = async (db: DB, saleId: string) => (await db.select().from(sales).where(eq(sales.id, saleId)))[0];

async function openPayPage(token: string): Promise<{ notFound: true } | { notFound: false; html: string }> {
  const { default: Page } = await import("../app/pagar/[token]/page");
  try {
    return { notFound: false, html: renderToStaticMarkup(await Page({ params: Promise.resolve({ token }) })) };
  } catch (error) {
    if ((error as { digest?: string }).digest === "NEXT_HTTP_ERROR_FALLBACK;404") return { notFound: true };
    throw error;
  }
}

// ---------- cenário integrado (Asaas de mentira) para REQ-004, REQ-005 e REQ-006 ----------
let shared: ReturnType<typeof testDatabase> | undefined;
let configured: Promise<string> | undefined;
async function integratedDatabase() {
  shared ??= testDatabase();
  const db = await shared;
  configured ??= configurePlatform(db);
  return { db, webhookToken: await configured };
}

let eventSequence = 0;
async function sendWebhook(db: DB, webhookToken: string, fake: FakeAsaas, name: string, paymentId: string) {
  const body = { id: `evt_link_${(eventSequence += 1)}`, event: name, payment: { id: paymentId } };
  const request = new Request("http://localhost/api/webhooks/asaas", { method: "POST", headers: { "content-type": "application/json", "asaas-access-token": webhookToken }, body: JSON.stringify(body) });
  return handleAsaasWebhook(request, { db, fetch: fake.fetch, now: NOW });
}

// Estado que o REQ-003 deixa pronto: venda à vista de origem 'link', cobrança pendente de R$ 100,00 vencendo hoje, estoque ainda não baixado.
// Montado direto no banco para que REQ-004, REQ-005 e REQ-006 não dependam da função do REQ-003.
async function linkScenario(db: DB, id: string, options: { stock: number | null; document?: string }) {
  const { org, client, chargeId } = await integratedCharge(db, id, { amountCents: 10_000, dueOn: TODAY, document: options.document });
  const productId = await product(db, org, { stockQuantity: options.stock });
  const saleId = `sale-${id}`;
  await db.insert(sales).values({
    id: saleId,
    organizationId: org,
    code: "VEN-0001",
    clientId: client,
    soldOn: TODAY,
    discountCents: 0,
    totalCents: 10_000,
    notes: "",
    mode: "avista",
    status: "aguardando",
    installmentCount: 1,
    periodicity: null,
    createdAt: NOW.toISOString(),
    source: "link",
  } as never);
  await db.insert(saleItems).values({ id: `item-${id}`, organizationId: org, saleId, catalogItemId: productId, description: "Sérum Facial Vitamina C", kind: "produto", quantity: 1, unitCents: 10_000, totalCents: 10_000 });
  await db.update(charges).set({ saleId, number: 1, count: 1 }).where(eq(charges.id, chargeId));
  return { org, client, chargeId, saleId, productId };
}

async function startPix(db: DB, fake: FakeAsaas, chargeId: string) {
  await startCheckout(db, { chargeId, method: "pix" }, { fetch: fake.fetch, now: NOW });
  return (await chargeRow(db, chargeId)).asaasPaymentId ?? "";
}

// ============================================================================
// REQ-001
// ============================================================================
test("REQ-001: o vendedor copia o link e o servidor devolve /p/{código} curto assinado para o produto", async (t) => {
  const productPayUrl = await seam<ProductPayUrl>("./pay-link", "productPayUrl");
  const db = await testDatabase();
  const org = await addOrganization(db, "org-req001");
  const outra = await addOrganization(db, "org-req001-outra");
  const sérum = await product(db, org); // ativo, R$ 100,00
  assert.equal(can("vendedor", "catalogo.gravar"), true, "pré-condição: o vendedor tem catalogo.gravar");

  await t.test("produto ativo de R$ 100,00 gera a URL curta assinada para o produto", async () => {
    const url = await productPayUrl(db, org, sérum, ORIGIN);
    const found = /^https:\/\/loja\.exemplo\.com\.br\/p\/([A-Za-z0-9_-]{31})$/.exec(url);
    assert.ok(found, `a URL precisa ser {origem}/p/{código}, veio ${url}`);
    assert.deepEqual(readShortCode(found[1]), { kind: "product", id: sérum });
    assert.equal(verifyToken(tokenForShortCode(found[1])!), `produto:${sérum}`);
  });

  await t.test("categoria imóvel também gera link", async () => {
    const imovel = await product(db, org, { name: "Apartamento 302", category: "imóvel", priceCents: cents(45_000_000) });
    const found = /\/p\/([^/?#]+)$/.exec(await productPayUrl(db, org, imovel, ORIGIN));
    assert.ok(found);
    assert.equal(verifyToken(tokenForShortCode(found[1])!), `produto:${imovel}`);
  });

  await t.test("produto inativo, inexistente ou de outra empresa não gera link (404)", async () => {
    const inativo = await product(db, org, { name: "Produto parado" });
    await db.update(catalogItems).set({ active: false }).where(eq(catalogItems.id, inativo));
    const alheio = await product(db, outra, { name: "Produto da outra empresa" });
    for (const id of [inativo, "nao-existe", alheio]) {
      await assert.rejects(() => productPayUrl(db, org, id, ORIGIN), (error) => error instanceof DomainError, `o produto ${id} não pode gerar link`);
    }
  });
});

// ============================================================================
// REQ-002
// ============================================================================
test("REQ-002: /pagar/{token} de produto mostra foto, nome, descrição, R$ 100,00 e o formulário nome, WhatsApp e CPF/CNPJ", async (t) => {
  const db = await getDb();
  const org = await addOrganization(db, "org-req002");
  await db.update(organizations).set({ tradeName: "Estúdio Bella" }).where(eq(organizations.id, org));
  const sérum = await product(db, org, { stockQuantity: 5 });
  await saveCatalogPhoto(db, org, sérum, parsePhoto(Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3])));
  const [photo] = await db.select().from(catalogImages).where(eq(catalogImages.catalogItemId, sérum));
  const maria = await addClient(db, org, "Maria Souza"); // já cadastrada com este CPF
  await db.update(clients).set({ document: CPF }).where(eq(clients.id, maria));

  await t.test("token válido: produto com preço e formulário vazio com a dica da nota fiscal", async () => {
    const page = await openPayPage(signToken(`produto:${sérum}`));
    assert.equal(page.notFound, false, "o token de produto válido não pode devolver notFound");
    if (page.notFound) return;
    const { html } = page;
    assert.ok(html.includes("Sérum Facial Vitamina C"), "nome do produto");
    assert.ok(html.includes("Hidratação profunda para pele seca"), "descrição do produto");
    assert.match(html, /R\$\s100,00/, "preço de R$ 100,00");
    assert.ok(html.includes(`/api/fotos/${photo.id}`), "foto do produto");
    assert.ok((html.match(/<input/g) ?? []).length >= 3, "um campo para cada dado do comprador");
    assert.match(html, /nome/i);
    assert.match(html, /whatsapp/i);
    assert.match(html, /cpf\s*\/\s*cnpj/i);
    assert.ok(html.includes("Opcional, para emitir nota fiscal"), "a dica do documento");
    assert.ok(!html.includes("Maria"), "não mostra o nome de um cliente reaproveitado por CPF");
  });

  await t.test("token inválido ou produto inativo ou inexistente devolve notFound", async () => {
    const inativo = await product(db, org, { name: "Produto parado" });
    await db.update(catalogItems).set({ active: false }).where(eq(catalogItems.id, inativo));
    const tokens = [`${signToken(`produto:${sérum}`)}x`, "lixo", signToken(`produto:${inativo}`), signToken("produto:nao-existe")];
    for (const token of tokens) assert.deepEqual(await openPayPage(token), { notFound: true }, token);
  });
});

// ============================================================================
// REQ-003
// ============================================================================
test("REQ-003: o formulário cria ou reusa o cliente por documento, cria venda à vista de origem 'link' e cobrança pendente, sem baixar estoque", async (t) => {
  const submitBuyerForm = await seam<SubmitBuyerForm>("./pay-buyer", "submitBuyerForm");
  const db = await testDatabase();
  const org = await addOrganization(db, "org-req003");
  const sérum = await product(db, org); // R$ 100,00, estoque 1
  const input: BuyerInput = { nome: "Maria Souza", whatsapp: WHATSAPP, document: CPF, catalogItemId: sérum };
  const ctx: Ctx = { ip: "198.51.100.3", now: NOW };
  let firstSaleId = "";
  let firstClientId = "";

  await t.test("cliente novo: venda e cobrança de R$ 100,00 à vista, vencimento hoje, estoque intacto, devolve o token da cobrança", async () => {
    const result = await submitBuyerForm(db, input, ctx);
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) return;
    const chargeId = verifyToken(result.chargeToken);
    assert.ok(chargeId, "chargeToken é o id da cobrança assinado");
    const [charge] = await db.select().from(charges).where(eq(charges.id, chargeId));
    assert.equal(charge.amountCents, 10_000);
    assert.equal(charge.paidCents, 0);
    assert.equal(charge.status, "pendente");
    assert.equal(charge.dueOn, TODAY);
    assert.ok(charge.saleId);
    firstSaleId = charge.saleId;
    const sale = await saleOf(db, charge.saleId);
    assert.equal(sale.mode, "avista");
    assert.equal(sale.totalCents, 10_000);
    assert.equal(sale.soldOn, TODAY);
    assert.equal(sale.status, "aguardando");
    const [origem] = await rows<{ source: string }>(db, sql`select source from sales where id = ${sale.id}`);
    assert.equal(origem.source, "link");
    const items = await db.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
    assert.equal(items.length, 1);
    assert.equal(items[0].quantity, 1);
    assert.equal(items[0].unitCents, 10_000);
    assert.equal(items[0].catalogItemId, sérum);
    const buyers = await db.select().from(clients).where(eq(clients.organizationId, org));
    assert.equal(buyers.length, 1);
    assert.equal(buyers[0].name, "Maria Souza");
    assert.equal(buyers[0].whatsapp, WHATSAPP);
    assert.equal(buyers[0].document.replace(/\D/g, ""), CPF_DIGITOS);
    assert.equal(sale.clientId, buyers[0].id);
    firstClientId = buyers[0].id;
    assert.equal(await stockOf(db, sérum), 1, "o estoque não baixa na criação");
    assert.equal((await movesOf(db, org)).length, 0, "nenhum movimento de estoque na criação");
  });

  await t.test("mesmo documento (só dígitos) reusa o cliente e mantém o WhatsApp já cadastrado", async () => {
    const result = await submitBuyerForm(db, { ...input, nome: "Maria S.", whatsapp: "(11) 97777-6666", document: CPF_DIGITOS }, ctx);
    assert.equal(result.ok, true, JSON.stringify(result));
    if (!result.ok) return;
    const [charge] = await db.select().from(charges).where(eq(charges.id, verifyToken(result.chargeToken) ?? ""));
    assert.notEqual(charge.saleId, firstSaleId, "é outra venda");
    assert.equal((await saleOf(db, charge.saleId ?? "")).clientId, firstClientId);
    const buyers = await db.select().from(clients).where(eq(clients.organizationId, org));
    assert.equal(buyers.length, 1, "o cliente foi reaproveitado, não duplicado");
    assert.equal(buyers[0].whatsapp, WHATSAPP, "cliente existente mantém o WhatsApp já cadastrado");
    assert.equal(await stockOf(db, sérum), 1);
  });

  await t.test("erros: dados incompletos, CPF ou CNPJ inválido, estoque insuficiente; nenhuma venda é criada", async () => {
    const semEstoque = await product(db, org, { name: "Esgotado", stockQuantity: 0 });
    const before = await countOf(db, "sales", org);
    const cases: [string, BuyerInput, string][] = [
      ["nome vazio", { ...input, nome: "" }, "dados incompletos"],
      ["CPF inválido", { ...input, document: "123.456.789-00" }, "CPF ou CNPJ inválido"],
      ["estoque zero", { ...input, catalogItemId: semEstoque }, "estoque insuficiente"],
    ];
    for (const [name, body, error] of cases) {
      const result = await submitBuyerForm(db, body, ctx);
      assert.equal(result.ok, false, name);
      if (!result.ok) assert.equal(result.error, error, name);
    }
    assert.equal(await countOf(db, "sales", org), before);
  });

  await t.test("empresa com plano bloqueado: 'seu plano não permite vender agora'", async () => {
    const bloqueada = await addOrganization(db, "org-req003-bloqueada");
    await db.insert(subscriptions).values({ id: "sub-req003", organizationId: bloqueada, planCode: "gestao", status: "cancelada", trialEndsOn: "2026-01-01", periodEndsOn: "2026-02-01" });
    const item = await product(db, bloqueada);
    const result = await submitBuyerForm(db, { ...input, catalogItemId: item }, ctx);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error, "seu plano não permite vender agora");
    assert.equal(await countOf(db, "sales", bloqueada), 0);
  });
});

// ============================================================================
// REQ-004
// ============================================================================
test("REQ-004: o checkout do link cria a cobrança no Asaas de R$ 100,00 com externalReference e devolve o QR Code; boleto sai e cartão usa CREDIT_CARD", async (t) => {
  const { db } = await integratedDatabase();

  await t.test("criterio: Pix de R$ 100,00 chama o Asaas com valor 100, externalReference = id da cobrança e devolve QR Code", async () => {
    const { chargeId } = await linkScenario(db, "org-req004-pix", { stock: 1 });
    const fake = fakeAsaas();
    const view = await startCheckout(db, { chargeId, method: "pix" }, { fetch: fake.fetch, now: NOW });
    assert.equal(view.kind, "pix");
    if (view.kind !== "pix") return;
    assert.equal(view.valueCents, 10_000);
    assert.ok(view.payload.length > 0, "o QR Code (copia e cola) vem na resposta");
    assert.ok(view.image.length > 0, "a imagem do QR Code vem na resposta");
    const [created] = fake.callsTo("POST", /^\/payments$/);
    assert.equal(created.body?.value, 100);
    assert.equal(created.body?.billingType, "PIX");
    assert.equal(created.body?.externalReference, chargeId);
  });

  await t.test("erro: documento inválido devolve 'CPF ou CNPJ inválido. Confira os números.'", async () => {
    const { chargeId } = await linkScenario(db, "org-req004-doc", { stock: 1, document: "" });
    const fake = fakeAsaas();
    await assert.rejects(
      () => startCheckout(db, { chargeId, method: "pix", document: "123" }, { fetch: fake.fetch, now: NOW }),
      (error) => error instanceof NeedsDocumentError && error.message === "CPF ou CNPJ inválido. Confira os números.",
    );
    assert.equal(fake.callsTo("POST", /^\/payments$/).length, 0);
  });

  await t.test("regra: boleto é aceito no link de produto (checkout v1) com billingType BOLETO", async () => {
    const { chargeId } = await linkScenario(db, "org-req004-boleto", { stock: 1 });
    const fake = fakeAsaas();
    const view = await startCheckout(db, { chargeId, method: "boleto" }, { fetch: fake.fetch, now: NOW });
    assert.equal(view.kind, "boleto");
    const [created] = fake.callsTo("POST", /^\/payments$/);
    assert.equal(created.body?.billingType, "BOLETO");
    assert.equal(created.body?.externalReference, chargeId);
  });

  await t.test("regra: cartão no link de produto cria a cobrança com billingType CREDIT_CARD, não UNDEFINED", async () => {
    const { chargeId } = await linkScenario(db, "org-req004-cartao", { stock: 1 });
    const fake = fakeAsaas();
    const view = await startCheckout(db, { chargeId, method: "cartao" }, { fetch: fake.fetch, now: NOW });
    assert.equal(view.kind, "card");
    const [created] = fake.callsTo("POST", /^\/payments$/);
    assert.equal(created.body?.billingType, "CREDIT_CARD");
    assert.equal(created.body?.externalReference, chargeId);
  });
});

// ============================================================================
// REQ-005
// ============================================================================
test("REQ-005: o webhook baixa a cobrança e reduz o estoque em 1 (RECEIVED ou CONFIRMED); estoque zerado deixa o produto indisponível", async (t) => {
  const { db, webhookToken } = await integratedDatabase();

  for (const evento of ["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"] as const) {
    await t.test(`${evento}: recebimento registrado, cobrança paga e estoque de 1 vai a zero`, async () => {
      const { org, chargeId, saleId, productId } = await linkScenario(db, `org-req005-${evento.toLowerCase()}`, { stock: 1 });
      const fake = fakeAsaas();
      const paymentId = await startPix(db, fake, chargeId);
      fake.settle(paymentId, evento === "PAYMENT_RECEIVED" ? "RECEIVED" : "CONFIRMED", TODAY);
      const response = await sendWebhook(db, webhookToken, fake, evento, paymentId);
      assert.equal(response.status, 200);

      const received = await db.select().from(payments).where(eq(payments.chargeId, chargeId));
      assert.equal(received.length, 1);
      assert.equal(received[0].amountCents, 10_000);
      const charge = await chargeRow(db, chargeId);
      assert.equal(charge.status, "paga");
      assert.equal(charge.paidCents, 10_000);
      assert.equal((await saleOf(db, saleId)).status, "paga");
      assert.equal(await stockOf(db, productId), 0, "o produto perde 1 unidade e, com estoque 0, deixa de estar disponível");
      const moves = await movesOf(db, org);
      assert.equal(moves.length, 1);
      assert.equal(moves[0].quantity, -1);
      assert.equal(moves[0].saleId, saleId);
    });
  }

  await t.test("o evento repetido (CONFIRMED e depois RECEIVED) baixa o estoque uma vez só", async () => {
    const { org, chargeId, productId } = await linkScenario(db, "org-req005-repetido", { stock: 3 });
    const fake = fakeAsaas();
    const paymentId = await startPix(db, fake, chargeId);
    fake.settle(paymentId, "CONFIRMED", TODAY);
    await sendWebhook(db, webhookToken, fake, "PAYMENT_CONFIRMED", paymentId);
    fake.settle(paymentId, "RECEIVED", TODAY);
    await sendWebhook(db, webhookToken, fake, "PAYMENT_RECEIVED", paymentId);
    assert.equal(await stockOf(db, productId), 2);
    assert.equal((await movesOf(db, org)).length, 1);
  });

  await t.test("regra: corrida de estoque (estoque já zerado) não desfaz o pagamento e o erro fica registrado", async () => {
    const { org, chargeId, productId } = await linkScenario(db, "org-req005-corrida", { stock: 1 });
    const fake = fakeAsaas();
    const paymentId = await startPix(db, fake, chargeId);
    await db.update(catalogItems).set({ stockQuantity: 0 }).where(eq(catalogItems.id, productId)); // outro comprador levou a última unidade
    fake.settle(paymentId, "RECEIVED", TODAY);
    const response = await sendWebhook(db, webhookToken, fake, "PAYMENT_RECEIVED", paymentId);
    assert.equal(response.status, 200, "o webhook não falha: o Asaas não pode reenviar um dinheiro já recebido");
    const charge = await chargeRow(db, chargeId);
    assert.equal(charge.status, "paga");
    assert.equal((await db.select().from(payments).where(eq(payments.chargeId, chargeId))).length, 1);
    assert.equal(await stockOf(db, productId), 0, "o estoque não fica negativo");
    assert.ok((await db.select().from(errorEvents).where(eq(errorEvents.organizationId, org))).length >= 1, "o erro da baixa de estoque é registrado");
  });

  await t.test("regra: produto sem controle de estoque não baixa nada e a cobrança é paga", async () => {
    const { org, chargeId, productId } = await linkScenario(db, "org-req005-sem-controle", { stock: null });
    const fake = fakeAsaas();
    const paymentId = await startPix(db, fake, chargeId);
    fake.settle(paymentId, "RECEIVED", TODAY);
    await sendWebhook(db, webhookToken, fake, "PAYMENT_RECEIVED", paymentId);
    assert.equal((await chargeRow(db, chargeId)).status, "paga");
    assert.equal(await stockOf(db, productId), null);
    assert.equal((await movesOf(db, org)).length, 0);
  });
});

// ============================================================================
// REQ-006
// ============================================================================
// Estado "venda de origem 'link' já baixada": recebimento do Asaas registrado e estoque de 1 baixado para 0 na confirmação.
async function settledLinkSale(db: DB, id: string) {
  const scenario = await linkScenario(db, id, { stock: 1 });
  const fake = fakeAsaas();
  const paymentId = await startPix(db, fake, scenario.chargeId);
  fake.settle(paymentId, "RECEIVED", TODAY);
  await registerPayment(db, scenario.org, { chargeId: scenario.chargeId, amountCents: cents(10_000), feeCents: cents(0), paidOn: TODAY, method: "Pix", note: "Pago pelo Asaas", idempotencyKey: asaasKey(paymentId) });
  if ((await stockOf(db, scenario.productId)) === 1) {
    // O REQ-005 ainda não baixou o estoque: reproduz aqui só o estado final da baixa, como o consumeStock deixa (estoque e movimento 'venda').
    await db.update(catalogItems).set({ stockQuantity: 0 }).where(eq(catalogItems.id, scenario.productId));
    await db.insert(stockMoves).values({ id: `move-${id}`, organizationId: scenario.org, catalogItemId: scenario.productId, saleId: scenario.saleId, quantity: -1, reason: "venda", createdAt: NOW.toISOString() });
  }
  assert.equal(await stockOf(db, scenario.productId), 0, "pré-condição: a venda está baixada");
  assert.equal((await saleOf(db, scenario.saleId)).status, "paga", "pré-condição: a venda está paga");
  return { ...scenario, fake, paymentId };
}

const devolvidos = async (db: DB, org: string, saleId: string) => (await movesOf(db, org)).filter((move) => move.saleId === saleId && move.quantity > 0);

test("REQ-006: o estorno reverte o recebimento, cancela a venda de origem 'link' e devolve o estoque uma única vez", async (t) => {
  const { db, webhookToken } = await integratedDatabase();

  await t.test("PAYMENT_REFUNDED: recebimento revertido, venda cancelada, estoque de volta a 1, e um segundo evento não devolve de novo", async () => {
    const { org, chargeId, saleId, productId, fake, paymentId } = await settledLinkSale(db, "org-req006-refund");
    fake.setStatus(paymentId, "REFUNDED");
    const response = await sendWebhook(db, webhookToken, fake, "PAYMENT_REFUNDED", paymentId);
    assert.equal(response.status, 200);

    const [received] = await db.select().from(payments).where(eq(payments.chargeId, chargeId));
    assert.ok(received.reversedAt, "o recebimento foi revertido");
    assert.equal((await chargeRow(db, chargeId)).paidCents, 0);
    assert.equal((await saleOf(db, saleId)).status, "cancelada");
    assert.equal(await stockOf(db, productId), 1, "o estoque baixado volta");
    assert.equal((await devolvidos(db, org, saleId)).length, 1);

    await sendWebhook(db, webhookToken, fake, "PAYMENT_CHARGEBACK_DISPUTE", paymentId);
    assert.equal(await stockOf(db, productId), 1, "a devolução é idempotente: não devolve duas vezes");
    assert.equal((await devolvidos(db, org, saleId)).length, 1);
  });

  await t.test("regra: PAYMENT_CHARGEBACK_DISPUTE também desfaz, cancela a venda e devolve o estoque", async () => {
    const { org, saleId, productId, fake, paymentId } = await settledLinkSale(db, "org-req006-chargeback");
    fake.setStatus(paymentId, "CHARGEBACK_REQUESTED");
    await sendWebhook(db, webhookToken, fake, "PAYMENT_CHARGEBACK_DISPUTE", paymentId);
    assert.equal((await saleOf(db, saleId)).status, "cancelada");
    assert.equal(await stockOf(db, productId), 1);
    assert.equal((await devolvidos(db, org, saleId)).length, 1);
  });

  await t.test("regra: estorno de venda que nunca baixou estoque não inventa estoque", async () => {
    const { org, chargeId, saleId, productId } = await linkScenario(db, "org-req006-sem-baixa", { stock: 1 });
    const fake = fakeAsaas();
    const paymentId = await startPix(db, fake, chargeId);
    await db.update(catalogItems).set({ stockQuantity: 0 }).where(eq(catalogItems.id, productId)); // o estoque já tinha acabado por outra venda
    await registerPayment(db, org, { chargeId, amountCents: cents(10_000), feeCents: cents(0), paidOn: TODAY, method: "Pix", note: "Pago pelo Asaas", idempotencyKey: asaasKey(paymentId) });
    assert.equal((await movesOf(db, org)).filter((move) => move.saleId === saleId).length, 0, "pré-condição: não houve baixa registrada para esta venda");
    fake.setStatus(paymentId, "REFUNDED");
    await sendWebhook(db, webhookToken, fake, "PAYMENT_REFUNDED", paymentId);
    assert.equal((await saleOf(db, saleId)).status, "cancelada");
    assert.equal(await stockOf(db, productId), 0, "só devolve se houve baixa na confirmação (stock_moves)");
    assert.equal((await devolvidos(db, org, saleId)).length, 0);
  });
});

// ============================================================================
// REQ-007
// ============================================================================
test("REQ-007: produto de categoria imóvel abre formulário de interesse (nome, WhatsApp, mensagem), sem pagamento, e grava o lead", async (t) => {
  const db = await getDb();
  const org = await addOrganization(db, "org-req007");
  const imovel = await product(db, org, { name: "Apartamento 302 Vista Mar", description: "2 quartos com varanda", category: "imóvel", priceCents: cents(45_000_000), stockQuantity: null });

  await t.test("a página mostra o produto e o formulário de interesse, sem CPF/CNPJ nem pagamento", async () => {
    const page = await openPayPage(signToken(`produto:${imovel}`));
    assert.equal(page.notFound, false, "o link do imóvel não pode devolver notFound");
    if (page.notFound) return;
    const { html } = page;
    assert.ok(html.includes("Apartamento 302 Vista Mar"));
    assert.ok(html.includes("2 quartos com varanda"));
    assert.match(html, /nome/i);
    assert.match(html, /whatsapp/i);
    assert.match(html, /mensagem/i);
    assert.doesNotMatch(html, /cpf|cnpj/i, "formulário de interesse não pede documento");
    assert.ok(!html.includes("Preencha para emitir sua nota fiscal"));
    assert.doesNotMatch(html, /pix|cart[ãa]o|boleto/i, "sem iniciar pagamento");
  });

  await t.test("o envio grava o lead com nome, WhatsApp e mensagem, e não cria venda nem cobrança", async () => {
    const createLead = await seam<CreateLead>("./lead", "createLead");
    const input: LeadInput = { nome: "Carlos Lima", whatsapp: "(92) 99111-2233", mensagem: "Quero visitar no sábado", organizationId: org, catalogItemId: imovel };
    const result = await createLead(db, input, { ip: "198.51.100.7", now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result));
    const leads = await rows(db, sql`select * from leads where organization_id = ${org}`);
    assert.equal(leads.length, 1);
    const stored = JSON.stringify(Object.values(leads[0]));
    for (const value of ["Carlos Lima", "(92) 99111-2233", "Quero visitar no sábado", imovel]) assert.ok(stored.includes(value), `o lead guarda ${value}`);
    assert.equal(await countOf(db, "sales", org), 0);
    assert.equal(await countOf(db, "charges", org), 0);
  });

  await t.test("erro: dados incompletos não gravam lead", async () => {
    const createLead = await seam<CreateLead>("./lead", "createLead");
    const base: LeadInput = { nome: "Carlos Lima", whatsapp: "(92) 99111-2233", mensagem: "Oi", organizationId: org, catalogItemId: imovel };
    for (const body of [{ ...base, nome: "" }, { ...base, whatsapp: "" }]) {
      const result = await createLead(db, body, { ip: "198.51.100.8", now: NOW });
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error, "dados incompletos");
    }
    assert.equal(await countOf(db, "leads", org), 1, "continua só o lead válido");
  });
});

// ============================================================================
// REQ-008
// ============================================================================
test("REQ-008: o mesmo IP com mais de 10 pedidos em uma hora tem os seguintes recusados com 'limite de envios atingido'", async (t) => {
  const submitBuyerForm = await seam<SubmitBuyerForm>("./pay-buyer", "submitBuyerForm");
  const createLead = await seam<CreateLead>("./lead", "createLead");
  const db = await testDatabase();
  const org = await addOrganization(db, "org-req008");
  const livre = await product(db, org, { stockQuantity: null }); // sem controle de estoque: só o limite pode recusar
  const input: BuyerInput = { nome: "Maria Souza", whatsapp: WHATSAPP, document: CPF, catalogItemId: livre };

  await t.test("formulário de compra: 10 pedidos passam, o 11º é recusado, outro IP passa, e uma hora depois o IP volta a passar", async () => {
    const ip = "203.0.113.50";
    for (let n = 1; n <= 10; n += 1) {
      const result = await submitBuyerForm(db, input, { ip, now: NOW });
      assert.equal(result.ok, true, `o pedido ${n} de 10 passa: ${JSON.stringify(result)}`);
    }
    const eleventh = await submitBuyerForm(db, input, { ip, now: NOW });
    assert.equal(eleventh.ok, false, "o 11º pedido na mesma hora é recusado");
    if (!eleventh.ok) assert.equal(eleventh.error, "limite de envios atingido");
    assert.equal(await countOf(db, "sales", org), 10, "o pedido recusado não cria venda");

    const other = await submitBuyerForm(db, input, { ip: "203.0.113.51", now: NOW });
    assert.equal(other.ok, true, "o limite é por IP");
    const later = await submitBuyerForm(db, input, { ip, now: new Date(NOW.getTime() + 61 * 60 * 1000) });
    assert.equal(later.ok, true, "passada a hora, o IP volta a poder enviar");
  });

  await t.test("formulário de interesse (lead): 10 pedidos passam e o 11º é recusado", async () => {
    const ip = "203.0.113.52";
    const lead: LeadInput = { nome: "Carlos Lima", whatsapp: "(92) 99111-2233", mensagem: "Quero visitar", organizationId: org, catalogItemId: livre };
    for (let n = 1; n <= 10; n += 1) {
      const result = await createLead(db, lead, { ip, now: NOW });
      assert.equal(result.ok, true, `o lead ${n} de 10 passa: ${JSON.stringify(result)}`);
    }
    const eleventh = await createLead(db, lead, { ip, now: NOW });
    assert.equal(eleventh.ok, false);
    if (!eleventh.ok) assert.equal(eleventh.error, "limite de envios atingido");
    assert.equal(await countOf(db, "leads", org), 10);
  });
});
