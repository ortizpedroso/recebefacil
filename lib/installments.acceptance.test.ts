// Testes de aceite do PARCELAMENTO NO LINK DE PRODUTO: REQ-P1 a REQ-P6, uma para cada premissa da spec do parcelamento.
//
//   Premissa 1  REQ-P1  O lojista define, por produto, o parcelamento máximo: "À vista" ou "Até N parcelas" (N de 2 a 12). Default: à vista.
//   Premissa 2  REQ-P2  No link, o comprador escolhe o número de parcelas, de 1 até o máximo do produto.
//   Premissa 3  REQ-P3  Venda de 1 parcela continua à vista (mode "avista", vence hoje), como já funciona.
//   Premissa 4  REQ-P4  Venda com N>1 é "parcelado": N cobranças que dividem o total (preço base + acréscimo do Asaas, ver asaas-fees.acceptance.test.ts)
//                       em centavos inteiros (o resto na 1ª), a 1ª vence hoje e as demais a cada 30 dias.
//   Premissa 5  REQ-P5  Pix é sempre à vista (1 parcela). Cartão processa as parcelas escolhidas: o Asaas recebe o installmentCount.
//   Premissa 6  REQ-P6  Sem Asaas conectado (modo gestão), as N parcelas ficam registradas para o lojista cobrar manualmente.
//
// Regra da casa: o valor esperado sai da premissa, nunca de uma execução do código.
// Quem implementa não edita, apaga nem afrouxa este arquivo.
//
// CONTRATO ASSUMIDO (a spec não nomeia estes campos; os nomes ficam todos aqui para ajustar em um lugar só):
//
//   Banco (lib/schema.ts + lib/sql.ts)                                                                     (REQ-P1)
//     catalog_items.max_installments  integer NOT NULL DEFAULT 1   (schema: catalogItems.maxInstallments)
//     1 = "À vista"; N de 2 a 12 = "Até N parcelas". Bancos antigos recebem a coluna na migração, com 1.
//   lib/tenant.ts     CatalogInput.maxInstallments?: number   (omitido = 1)                                  (REQ-P1)
//                     insertCatalog / updateCatalog gravam o campo. Valor que não seja inteiro de 1 a 12
//                     (0, 13, 2.5, negativo) é recusado com DomainError e nada é gravado.
//   components/product-dialog.tsx  exporta ProductForm({ product?, onDone }). ProductData ganha maxInstallments: number.   (REQ-P1)
//                     O cadastro tem o campo "Parcelamento": <select name="maxInstallments"> com <option value="1">À vista</option>
//                     e <option value="N">Até N parcelas</option> (N de 2 a 12). Produto novo abre com "À vista" marcado;
//                     produto existente abre com o valor dele marcado. saveCatalogAction lê formData "maxInstallments" e repassa
//                     (invólucro fino, não testado aqui: depende de sessão do Next).
//   lib/pay-page.ts   ProductPage.product ganha maxInstallments. app/pagar/[token]/page.tsx passa o máximo ao BuyerForm.  (REQ-P2)
//   components/product-forms.tsx  BuyerForm mostra <select name="installments"> com <option value="1">..<option value="max">.
//                     O rótulo da opção N traz "Nx" e o valor de cada parcela (ex.: "3x de R$ 40,00").
//                     Produto à vista: sem seletor, ou seletor só com a opção 1.
//   lib/pay-buyer.ts  submitBuyerForm(db, { ...BuyerInput, installments?: number }, ctx): installments omitido = 1.     (REQ-P2, P3, P4)
//                     installments que não seja inteiro de 1 até o máximo do produto: { ok: false, error } e nenhuma venda criada.
//                     O chargeToken devolvido é o da 1ª cobrança (a que vence hoje). submitBuyerAction repassa installments
//                     (invólucro fino, não testado aqui).
//   lib/plan.ts / lib/ledger.ts  createSale aceita o calendário "a cada 30 dias" para a venda de link; a spec não nomeia o campo.
//                     Por isso o teste olha o resultado (sales/charges), não a assinatura interna.                 (REQ-P4)
//   lib/asaas-checkout.ts  startCheckout(db, { chargeId, method }, deps):                                         (REQ-P5)
//                     - cartão numa venda de link de N parcelas: POST /payments com billingType CREDIT_CARD, installmentCount = N
//                       e o total de R$ da venda no formato do Asaas (totalValue = total, ou installmentValue = total / N);
//                     - Pix numa venda de link de N>1 parcelas: o Pix é à vista. A venda vira de 1 parcela (mode "avista"),
//                       com UMA cobrança ativa do valor total, e o Asaas recebe PIX com o valor total e sem installmentCount.
//   Modo gestão (REQ-P6) usa só o que já existe: listReceivables (visão do lojista) e loadPayPage (página manual do comprador).
//
// Onde a feature ainda não existe, o teste falha com "FEATURE AUSENTE" (coluna, módulo ou função que falta) ou na asserção do comportamento.
process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { startCheckout } from "./asaas-checkout";
import { getDb, type DB } from "./db";
import { DomainError } from "./errors";
import { createSale } from "./ledger";
import { cents, splitBalance } from "./money";
import { submitBuyerForm } from "./pay-buyer";
import { loadPayPage } from "./pay-page";
import { listReceivables } from "./receivables";
import { catalogItems, charges, clients, organizations, saleItems, sales, stockMoves } from "./schema";
import { signToken, verifyToken } from "./secret";
import { configurePlatform, fakeAsaas, integratedCharge, type FakeAsaas } from "./test-asaas";
import { addOrganization, saleInput, testDatabase } from "./test-support";
import { insertCatalog, updateCatalog } from "./tenant";

// O banco global (getDb) é o que a página pública lê. Fica numa pasta temporária.
process.env.RECEBEFACIL_DATA = mkdtempSync(join(tmpdir(), "recebefacil-installments-"));

const NOW = new Date("2026-11-17T15:00:00Z"); // 17/11/2026 em America/Sao_Paulo
const TODAY = "2026-11-17";
const CPF = "390.533.447-05"; // CPF válido
const WHATSAPP = "(92) 98888-1111";

// SPEC ATUALIZADA (taxas do Asaas): quem parcela o cartão paga o acréscimo de installmentSurchargeCents. O total da venda parcelada deixa de ser
// o preço base e passa a ser base + acréscimo; o Pix e o 1x continuam no preço base.
// O acréscimo equaliza o líquido INCLUINDO a margem da plataforma (default 100 bp + R$ 0,50). Valores escritos à mão a partir da regra, não lidos do código:
// preço base (centavos) -> parcelas -> acréscimo (centavos). Sem a margem seriam R$ 100,00: 3x R$ 2,74; R$ 120,00: 3x R$ 3,29 e 12x R$ 14,55.
const SURCHARGE: Record<number, Record<number, number>> = {
  10_000: { 3: 278 }, // R$ 100,00 em 3x: R$ 2,78
  12_000: { 2: 225, 3: 332, 12: 1_473 }, // R$ 120,00: 2x R$ 2,25; 3x R$ 3,32; 12x R$ 14,73
};
const surchargeOf = (base: number, count: number): number => (count === 1 ? 0 : (SURCHARGE[base]?.[count] ?? assert.fail(`sem valor de referência para R$ ${base / 100} em ${count}x`)));
const totalWith = (base: number, count: number) => base + surchargeOf(base, count);

// Calendário esperado de "a primeira hoje, as demais a cada 30 dias" (hoje + 30 x k). Escrito à mão, não calculado pelo código.
const DUE_3X = ["2026-11-17", "2026-12-17", "2027-01-16"];
const DUE_12X = ["2026-11-17", "2026-12-17", "2027-01-16", "2027-02-15", "2027-03-17", "2027-04-16", "2027-05-16", "2027-06-15", "2027-07-15", "2027-08-14", "2027-09-13", "2027-10-13"];

// ---------- contrato dos campos que ainda não existem ----------
type CatalogWithInstallments = Parameters<typeof insertCatalog>[2] & { maxInstallments?: number };
type BuyerWithInstallments = { nome: string; whatsapp: string; document: string; catalogItemId: string; installments?: number };

// ---------- apoio ----------
type Row = Record<string, unknown>;
async function rows<T = Row>(db: DB, query: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(query)).rows as T[];
}

// Sem a coluna, o resto do cenário nem monta: o erro seria um "column does not exist" cru do banco.
async function requireInstallmentsSchema(db: DB) {
  const found = await rows(db, sql`select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'catalog_items' and column_name = 'max_installments'`);
  assert.equal(found.length, 1, "FEATURE AUSENTE (REQ-P1): catalog_items não tem a coluna max_installments.");
}

const storedMax = async (db: DB, productId: string) => {
  const [row] = await rows<{ max_installments: number }>(db, sql`select max_installments from catalog_items where id = ${productId}`);
  return Number(row.max_installments);
};

function catalogInput(overrides: Partial<CatalogWithInstallments> = {}): CatalogWithInstallments {
  return { kind: "produto", name: "Kit Skincare Completo", description: "Rotina completa de cuidados com a pele", category: "cosméticos", sku: "", priceCents: cents(12_000), stockQuantity: null, ...overrides };
}

// Produto de R$ 120,00 com o parcelamento máximo dado. Confere que o valor chegou ao banco: sem isso o cenário não prova nada.
async function installmentProduct(db: DB, organizationId: string, maxInstallments: number | undefined, overrides: Partial<CatalogWithInstallments> = {}) {
  await requireInstallmentsSchema(db);
  const id = await insertCatalog(db, organizationId, catalogInput({ ...(maxInstallments === undefined ? {} : { maxInstallments }), ...overrides }));
  assert.equal(await storedMax(db, id), maxInstallments ?? 1, `pré-condição: o produto ficou com parcelamento máximo ${maxInstallments ?? 1}`);
  return id;
}

let ipSequence = 0;
const nextIp = () => `ip-parcelamento-${(ipSequence += 1)}`; // o limite de envios é por IP: cada pedido usa o seu

const saleOf = async (db: DB, saleId: string) => (await db.select().from(sales).where(eq(sales.id, saleId)))[0];
const countOfSales = async (db: DB, organizationId: string) => (await db.select().from(sales).where(eq(sales.organizationId, organizationId))).length;
const chargesOfSale = async (db: DB, organizationId: string, saleId: string) =>
  (await db.select().from(charges).where(and(eq(charges.organizationId, organizationId), eq(charges.saleId, saleId)))).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));

async function buy(db: DB, organizationId: string, productId: string, installments?: number) {
  const input: BuyerWithInstallments = { nome: "Maria Souza", whatsapp: WHATSAPP, document: CPF, catalogItemId: productId, ...(installments === undefined ? {} : { installments }) };
  const result = await submitBuyerForm(db, input, { ip: nextIp(), now: NOW });
  if (!result.ok) assert.fail(`a compra foi recusada: ${JSON.stringify(result)}`);
  const chargeId = verifyToken(result.chargeToken) ?? "";
  const [first] = await db.select().from(charges).where(eq(charges.id, chargeId));
  assert.ok(first?.saleId, "o chargeToken aponta para uma cobrança de venda");
  const sale = await saleOf(db, first.saleId);
  return { chargeToken: result.chargeToken, chargeId, firstCharge: first, sale, list: await chargesOfSale(db, organizationId, sale.id) };
}

async function openPayPage(token: string): Promise<string> {
  const { default: Page } = await import("../app/pagar/[token]/page");
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ token }) }));
}

const reaisOf = (value: number) => `${Math.floor(value / 100)},${String(value % 100).padStart(2, "0")}`; // 4000 -> "40,00"
const plain = (html: string) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

type Option = { value: string; selected: boolean; label: string };
function selectOptions(html: string, name: string): Option[] | null {
  const select = new RegExp(`<select[^>]*name="${name}"[^>]*>([\\s\\S]*?)</select>`).exec(html);
  if (!select) return null;
  return [...select[1].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((option) => ({
    value: /value="([^"]*)"/.exec(option[1])?.[1] ?? "",
    selected: /\bselected\b/.test(option[1]),
    label: plain(option[2]),
  }));
}

// ProductForm usa useRouter(): fora do Next, o teste monta o contexto do roteador como o app faz.
async function renderProductForm(product?: Record<string, unknown>): Promise<string> {
  const loaded = (await import("../components/product-dialog")) as Record<string, unknown>;
  assert.equal(typeof loaded.ProductForm, "function", "FEATURE AUSENTE (REQ-P1): components/product-dialog.tsx não exporta ProductForm().");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {} };
  const form = createElement(loaded.ProductForm as ComponentType<{ product?: Record<string, unknown>; onDone: () => void }>, { product, onDone() {} });
  return renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, form));
}

// ============================================================================
// REQ-P1
// ============================================================================
test("REQ-P1: o lojista define por produto o parcelamento máximo, 'À vista' ou 'Até N parcelas' (N de 2 a 12); o default é à vista", async (t) => {
  await t.test("produto cadastrado sem informar o parcelamento fica à vista (máximo 1)", async () => {
    const db = await testDatabase();
    await requireInstallmentsSchema(db);
    const org = await addOrganization(db, "org-p1-default");
    const id = await insertCatalog(db, org, catalogInput());
    assert.equal(await storedMax(db, id), 1, "Dado um produto cadastrado sem escolher o parcelamento, Então fica À vista");
  });

  await t.test("'Até 12 parcelas' e 'Até 2 parcelas' (os extremos) são gravados, e a edição troca 3 por 6 e volta para À vista", async () => {
    const db = await testDatabase();
    await requireInstallmentsSchema(db);
    const org = await addOrganization(db, "org-p1-grava");
    const doze = await insertCatalog(db, org, catalogInput({ name: "Notebook", priceCents: cents(480_000), maxInstallments: 12 }));
    const duas = await insertCatalog(db, org, catalogInput({ name: "Perfume", priceCents: cents(20_000), maxInstallments: 2 }));
    assert.equal(await storedMax(db, doze), 12);
    assert.equal(await storedMax(db, duas), 2);

    const kit = await insertCatalog(db, org, catalogInput({ maxInstallments: 3 }));
    assert.equal(await storedMax(db, kit), 3);
    await updateCatalog(db, org, kit, catalogInput({ maxInstallments: 6 }));
    assert.equal(await storedMax(db, kit), 6, "a edição muda o máximo de 3 para 6");
    await updateCatalog(db, org, kit, catalogInput({ maxInstallments: 1 }));
    assert.equal(await storedMax(db, kit), 1, "e volta para À vista");
    assert.equal((await db.select().from(catalogItems).where(eq(catalogItems.id, kit)))[0].priceCents, 12_000, "o preço não muda");
  });

  await t.test("fora de 'À vista' ou 'Até 2 a 12 parcelas' é recusado (0, 13, 2,5, negativo) e nada é gravado nem alterado", async () => {
    const db = await testDatabase();
    await requireInstallmentsSchema(db);
    const org = await addOrganization(db, "org-p1-invalido");
    const kit = await insertCatalog(db, org, catalogInput({ maxInstallments: 3 }));
    const before = (await db.select().from(catalogItems).where(eq(catalogItems.organizationId, org))).length;
    for (const invalid of [0, 13, 2.5, -3]) {
      await assert.rejects(() => insertCatalog(db, org, catalogInput({ name: "Inválido", maxInstallments: invalid })), (error) => error instanceof DomainError, `cadastrar com ${invalid} não pode passar`);
      await assert.rejects(() => updateCatalog(db, org, kit, catalogInput({ maxInstallments: invalid })), (error) => error instanceof DomainError, `editar para ${invalid} não pode passar`);
    }
    assert.equal((await db.select().from(catalogItems).where(eq(catalogItems.organizationId, org))).length, before, "nenhum produto novo");
    assert.equal(await storedMax(db, kit), 3, "o produto editado mantém o 3");
  });

  await t.test("o formulário de cadastro mostra o campo Parcelamento com À vista e Até 2 a Até 12 parcelas; produto novo abre em À vista e produto existente abre no valor dele", async () => {
    const created = await renderProductForm();
    assert.match(created, /Parcelamento/, "o campo se chama Parcelamento");
    const options = selectOptions(created, "maxInstallments");
    assert.ok(options, "FEATURE AUSENTE (REQ-P1): o formulário não tem o <select name=\"maxInstallments\">");
    assert.deepEqual(
      options.map((option) => [option.value, option.label]),
      [["1", "À vista"], ...Array.from({ length: 11 }, (_, index) => [String(index + 2), `Até ${index + 2} parcelas`])],
      "as opções são À vista e Até 2 até Até 12 parcelas, e nenhuma além disso",
    );
    assert.deepEqual(options.filter((option) => option.selected).map((option) => option.value), ["1"], "produto novo abre com À vista marcado");

    const edited = await renderProductForm({ id: "prod-1", name: "Kit Skincare Completo", kind: "produto", description: "", price: "120,00", category: "Cosméticos", sku: "", stock: "", photoId: null, maxInstallments: 6 });
    const editedOptions = selectOptions(edited, "maxInstallments");
    assert.ok(editedOptions, "o formulário de edição também tem o campo");
    assert.deepEqual(editedOptions.filter((option) => option.selected).map((option) => option.label), ["Até 6 parcelas"], "produto com máximo 6 abre com 'Até 6 parcelas' marcado");
  });
});

// ============================================================================
// REQ-P2
// ============================================================================
test("REQ-P2: no link, o comprador escolhe o número de parcelas de 1 até o máximo do produto", async (t) => {
  await t.test("a página do produto de R$ 120,00 com máximo 3 oferece 1x, 2x e 3x, com o valor de cada parcela, e nada além", async () => {
    const db = await getDb();
    const org = await addOrganization(db, "org-p2-pagina");
    const kit = await installmentProduct(db, org, 3);
    const options = selectOptions(await openPayPage(signToken(`produto:${kit}`)), "installments");
    assert.ok(options, "FEATURE AUSENTE (REQ-P2): o formulário do comprador não tem o <select name=\"installments\">");
    assert.deepEqual(options.map((option) => option.value), ["1", "2", "3"], "de 1 até o máximo 3, sem 4");
    assert.match(options[0].label, /120,00/, "1x: R$ 120,00");
    assert.match(options[1].label, /2\s*x/i);
    assert.match(options[1].label, new RegExp(reaisOf(Math.floor(totalWith(12_000, 2) / 2))), "2x de (R$ 120,00 + acréscimo) / 2");
    assert.match(options[2].label, /3\s*x/i);
    assert.match(options[2].label, new RegExp(reaisOf(Math.floor(totalWith(12_000, 3) / 3))), "3x de (R$ 120,00 + acréscimo) / 3");
  });

  await t.test("a página de produto à vista só deixa o comprador pagar em 1 vez", async () => {
    const db = await getDb();
    const org = await addOrganization(db, "org-p2-avista");
    const avista = await installmentProduct(db, org, undefined); // default: À vista
    const options = selectOptions(await openPayPage(signToken(`produto:${avista}`)), "installments");
    assert.ok(options === null || options.every((option) => option.value === "1"), "sem seletor, ou só com a opção 1");
  });

  await t.test("o envio aceita 1, 2 e 3 parcelas num produto com máximo 3 e grava a escolha do comprador", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p2-escolhe");
    const kit = await installmentProduct(db, org, 3);
    for (const choice of [1, 2, 3]) {
      const { sale, list } = await buy(db, org, kit, choice);
      assert.equal(sale.installmentCount, choice, `o comprador escolheu ${choice}x`);
      assert.equal(list.length, choice, `${choice} cobrança(s)`);
    }
    assert.equal(await countOfSales(db, org), 3);
  });

  await t.test("o servidor recusa o que passa do máximo do produto (4 no máximo 3, 13 no máximo 12, 2 num produto à vista) e o que não é número de parcelas (0, 2,5, negativo)", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p2-recusa");
    const kit = await installmentProduct(db, org, 3);
    const doze = await installmentProduct(db, org, 12, { name: "Notebook", priceCents: cents(480_000) });
    const avista = await installmentProduct(db, org, undefined, { name: "Perfume" });
    const attempts: [string, string, number][] = [
      ["4x num produto com máximo 3", kit, 4],
      ["0 parcela", kit, 0],
      ["2,5 parcelas", kit, 2.5],
      ["parcelas negativas", kit, -1],
      ["13x num produto com máximo 12", doze, 13],
      ["2x num produto à vista", avista, 2],
    ];
    for (const [name, catalogItemId, installments] of attempts) {
      const input: BuyerWithInstallments = { nome: "Maria Souza", whatsapp: WHATSAPP, document: CPF, catalogItemId, installments };
      const result = await submitBuyerForm(db, input, { ip: nextIp(), now: NOW });
      assert.equal(result.ok, false, name);
      if (!result.ok) assert.ok(result.error.length > 0, `${name}: a recusa traz o motivo`);
    }
    assert.equal(await countOfSales(db, org), 0, "nenhuma venda foi criada pelos pedidos recusados");

    const { sale, list } = await buy(db, org, doze, 12);
    assert.equal(sale.installmentCount, 12, "o próprio máximo (12 no máximo 12) é aceito");
    assert.equal(list.length, 12);
  });
});

// ============================================================================
// REQ-P3
// ============================================================================
test("REQ-P3: venda de 1 parcela continua à vista: mode 'avista', uma cobrança de R$ 120,00 que vence hoje", async (t) => {
  const expectAvista = async (db: DB, org: string, productId: string, installments: number | undefined) => {
    const { sale, list, firstCharge, chargeId } = await buy(db, org, productId, installments);
    assert.equal(sale.mode, "avista");
    assert.equal(sale.installmentCount, 1);
    assert.equal(sale.totalCents, 12_000);
    assert.equal(sale.status, "aguardando");
    assert.equal(sale.source, "link");
    assert.equal(sale.soldOn, TODAY);
    assert.equal(list.length, 1, "uma cobrança só");
    assert.equal(list[0].id, chargeId, "é a cobrança que o comprador recebe");
    assert.equal(firstCharge.amountCents, 12_000);
    assert.equal(firstCharge.paidCents, 0);
    assert.equal(firstCharge.status, "pendente");
    assert.equal(firstCharge.dueOn, TODAY, "vence hoje");
    assert.equal(firstCharge.number, 1);
    assert.equal(firstCharge.count, 1);
  };

  await t.test("produto com máximo 3 e o comprador escolhe 1x: à vista", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p3-escolhe-1");
    await expectAvista(db, org, await installmentProduct(db, org, 3), 1);
  });

  await t.test("produto com máximo 3 e o comprador não escolhe nada: à vista", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p3-omitido");
    await expectAvista(db, org, await installmentProduct(db, org, 3), undefined);
  });

  await t.test("produto à vista (default) continua vendendo à vista, com 1 explícito ou sem informar", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p3-produto-avista");
    const avista = await installmentProduct(db, org, undefined);
    await expectAvista(db, org, avista, 1);
    await expectAvista(db, org, avista, undefined);
  });
});

// ============================================================================
// REQ-P4
// ============================================================================
test("REQ-P4: venda com N>1 é 'parcelado': N cobranças de valores iguais, a 1ª vence hoje e as demais a cada 30 dias", async (t) => {
  await t.test("produto de R$ 120,00 em 3x: 3 cobranças (total com acréscimo) vencendo hoje, em 30 dias e em 60 dias", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p4-3x");
    const kit = await installmentProduct(db, org, 3);
    const { sale, list, firstCharge, chargeId } = await buy(db, org, kit, 3);

    assert.equal(sale.mode, "parcelado");
    assert.equal(sale.installmentCount, 3);
    assert.equal(sale.totalCents, totalWith(12_000, 3), "o total é o preço do produto mais o acréscimo do parcelamento, sem desconto");
    assert.equal(sale.discountCents, 0);
    assert.equal(sale.status, "aguardando");
    assert.equal(sale.source, "link");
    assert.equal(sale.soldOn, TODAY);
    assert.equal(list.length, 3, "3 cobranças");
    assert.deepEqual(list.map((charge) => charge.amountCents), splitBalance(cents(totalWith(12_000, 3)), 3), "3 cobranças que dividem o total com acréscimo, o resto na 1ª");
    assert.equal(list.reduce((sum, charge) => sum + charge.amountCents, 0), sale.totalCents, "as parcelas somam o total");
    assert.deepEqual(list.map((charge) => charge.dueOn), DUE_3X, "hoje (17/11/2026), em 30 dias (17/12/2026) e em 60 dias (16/01/2027)");
    assert.deepEqual(list.map((charge) => [charge.number, charge.count]), [[1, 3], [2, 3], [3, 3]]);
    assert.ok(list.every((charge) => charge.paidCents === 0 && charge.status === "pendente"), "todas pendentes e sem pagamento");
    assert.equal(chargeId, list[0].id, "o comprador recebe a 1ª cobrança, a que vence hoje");
    assert.equal(firstCharge.dueOn, TODAY);

    const items = await db.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
    assert.equal(items.length, 1);
    assert.equal(items[0].quantity, 1);
    assert.equal(items[0].unitCents, 12_000, "o item continua sendo 1 unidade de R$ 120,00: o acréscimo não vira item nem muda o preço");
    assert.equal(items[0].catalogItemId, kit);
    assert.equal((await db.select().from(clients).where(eq(clients.organizationId, org))).length, 1, "um comprador só, não um por parcela");
  });

  await t.test("o máximo de 12x de R$ 120,00 dá 12 cobranças que somam o total com acréscimo, a última 330 dias depois de hoje", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p4-12x");
    const kit = await installmentProduct(db, org, 12);
    const { sale, list } = await buy(db, org, kit, 12);
    assert.equal(sale.mode, "parcelado");
    assert.equal(sale.installmentCount, 12);
    assert.equal(list.length, 12);
    assert.equal(sale.totalCents, totalWith(12_000, 12), "o total é R$ 120,00 mais o acréscimo de 12x");
    assert.deepEqual(list.map((charge) => charge.amountCents), splitBalance(cents(totalWith(12_000, 12)), 12), "12 cobranças que dividem o total com acréscimo, o resto na 1ª");
    assert.deepEqual(list.map((charge) => charge.dueOn), DUE_12X, "a cada 30 dias, não a cada mês: a 12ª vence em 13/10/2027");
  });

  await t.test("total que não divide por N em centavos: R$ 100,00 em 3x soma exatamente o total com acréscimo, em centavos inteiros, com o resto de centavos na 1ª parcela", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p4-resto");
    const sérum = await installmentProduct(db, org, 3, { name: "Sérum Facial Vitamina C", priceCents: cents(10_000) });
    const { sale, list } = await buy(db, org, sérum, 3);
    const amounts = list.map((charge) => charge.amountCents);
    assert.equal(sale.mode, "parcelado");
    assert.equal(amounts.length, 3);
    const total = totalWith(10_000, 3);
    assert.equal(sale.totalCents, total, "o total é R$ 100,00 mais o acréscimo de 3x");
    assert.ok(amounts.every(Number.isInteger), `todas as parcelas em centavos inteiros, veio ${amounts}`);
    assert.deepEqual(amounts, splitBalance(cents(total), 3), "as parcelas dividem o total e o resto de centavos fica na 1ª");
    assert.equal(amounts.reduce((sum, amount) => sum + amount, 0), total, "as parcelas somam o total");
    assert.deepEqual(list.map((charge) => charge.dueOn), DUE_3X);
  });

  await t.test("a venda parcelada do link não baixa estoque na criação, como a de 1 parcela", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p4-estoque");
    const kit = await installmentProduct(db, org, 3, { stockQuantity: 1 });
    const { sale } = await buy(db, org, kit, 3);
    assert.equal(sale.mode, "parcelado");
    assert.equal((await db.select().from(catalogItems).where(eq(catalogItems.id, kit)))[0].stockQuantity, 1, "o estoque só baixa na confirmação do pagamento");
    assert.equal((await db.select().from(stockMoves).where(eq(stockMoves.organizationId, org))).length, 0);
  });
});

// ============================================================================
// REQ-P5
// ============================================================================
// Cenário integrado (Asaas de mentira). A venda nasce por createSale, que já existe, para o REQ-P5 não depender do REQ-P4:
// venda de origem 'link' de R$ 120,00 mais o acréscimo do parcelamento, em N cobranças (3x), ou em uma de R$ 120,00 (1x).
let shared: ReturnType<typeof testDatabase> | undefined;
let configured: Promise<string> | undefined;
async function integratedDatabase() {
  shared ??= testDatabase();
  const db = await shared;
  configured ??= configurePlatform(db);
  await configured;
  return db;
}

async function linkSaleOf(db: DB, id: string, count: number) {
  const { org, client } = await integratedCharge(db, id, { dueOn: TODAY });
  const productId = await insertCatalog(db, org, catalogInput());
  const saleId = await createSale(
    db,
    org,
    saleInput(client, {
      soldOn: TODAY,
      mode: count === 1 ? "avista" : "parcelado",
      installmentCount: count,
      firstDue: TODAY,
      periodicity: "mensal",
      method: "Cartão",
      source: "link",
      surchargeCents: cents(surchargeOf(12_000, count)),
      items: [{ catalogItemId: productId, description: "Kit Skincare Completo", kind: "produto", quantity: 1, unitCents: cents(12_000) }],
    }),
  );
  const list = await chargesOfSale(db, org, saleId);
  assert.equal(list.length, count, "pré-condição: a venda tem uma cobrança por parcela");
  return { org, saleId, list };
}

// O Asaas de mentira só entende `value`. Na API real, a compra parcelada manda installmentCount com totalValue ou installmentValue,
// e a resposta traz a 1ª parcela. O invólucro traduz isso sem esconder nenhum campo que o código enviou.
function installmentAwareFetch(fake: FakeAsaas): typeof fetch {
  return (async (input: URL | string | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if ((init?.method ?? "GET").toUpperCase() === "POST" && url.pathname.replace(/^\/v3/, "") === "/payments" && init?.body) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const count = Number(body.installmentCount ?? 1);
      if (body.value === undefined && count > 1) {
        const value = body.installmentValue !== undefined ? Number(body.installmentValue) : Number(body.totalValue) / count;
        return fake.fetch(input, { ...init, body: JSON.stringify({ ...body, value }) });
      }
    }
    return fake.fetch(input, init);
  }) as typeof fetch;
}

const installmentsSent = (body: Record<string, unknown> | null | undefined) => (body?.installmentCount === undefined ? 1 : Number(body.installmentCount));
// Total em reais que o Asaas vai cobrar pela compra parcelada, nos dois formatos que a API aceita.
const totalSent = (body: Record<string, unknown> | null | undefined) =>
  body?.totalValue !== undefined ? Number(body.totalValue) : body?.installmentValue !== undefined ? Number(body.installmentValue) * installmentsSent(body) : undefined;

test("REQ-P5: Pix é sempre à vista (1 parcela); cartão processa as parcelas escolhidas e o Asaas recebe o installmentCount", async (t) => {
  await t.test("cartão numa venda de link em 3x de R$ 120,00: o Asaas recebe CREDIT_CARD, installmentCount 3 e o total com acréscimo; em 1x vai sem parcelamento", async () => {
    const db = await integratedDatabase();
    const { list } = await linkSaleOf(db, "org-p5-cartao-3x", 3);
    const fake = fakeAsaas();
    const view = await startCheckout(db, { chargeId: list[0].id, method: "cartao" }, { fetch: installmentAwareFetch(fake), now: NOW });
    assert.equal(view.kind, "card");
    const [created] = fake.callsTo("POST", /^\/payments$/);
    assert.equal(created.body?.billingType, "CREDIT_CARD");
    assert.equal(created.body?.installmentCount, 3, "o Asaas recebe o installmentCount do cartão");
    const expectedTotal = totalWith(12_000, 3);
    assert.ok(expectedTotal > 12_000, "pré-condição: o acréscimo de 3x existe");
    assert.equal(Math.round((totalSent(created.body) ?? 0) * 100), expectedTotal, "o total cobrado no cartão é R$ 120,00 mais o acréscimo (totalValue ou installmentValue x N)");
    assert.equal(created.body?.externalReference, list[0].id);

    // Controle no mesmo cenário: cartão de 1 parcela não manda parcelamento.
    const single = await linkSaleOf(db, "org-p5-cartao-1x", 1);
    const fakeSingle = fakeAsaas();
    await startCheckout(db, { chargeId: single.list[0].id, method: "cartao" }, { fetch: installmentAwareFetch(fakeSingle), now: NOW });
    const [createdSingle] = fakeSingle.callsTo("POST", /^\/payments$/);
    assert.equal(createdSingle.body?.billingType, "CREDIT_CARD");
    assert.equal(installmentsSent(createdSingle.body), 1, "1 parcela no cartão: sem installmentCount maior que 1");
    assert.equal(createdSingle.body?.value, 120);
  });

  await t.test("Pix numa venda de link em 3x: o Pix é à vista, a venda vira de 1 parcela de R$ 120,00 (sem o acréscimo) e o Asaas recebe PIX de R$ 120,00 sem parcelamento", async () => {
    const db = await integratedDatabase();
    const { org, saleId, list } = await linkSaleOf(db, "org-p5-pix-3x", 3);
    assert.equal((await saleOf(db, saleId)).totalCents, totalWith(12_000, 3), "pré-condição: a venda parcelada carrega o acréscimo");
    const fake = fakeAsaas();
    const view = await startCheckout(db, { chargeId: list[0].id, method: "pix" }, { fetch: installmentAwareFetch(fake), now: NOW });
    assert.equal(view.kind, "pix");
    if (view.kind !== "pix") return;
    assert.equal(view.valueCents, 12_000, "o Pix é o preço base, R$ 120,00, sem o acréscimo");

    const [created] = fake.callsTo("POST", /^\/payments$/);
    assert.equal(created.body?.billingType, "PIX");
    assert.equal(created.body?.value, 120);
    assert.equal(installmentsSent(created.body), 1, "Pix nunca vai parcelado");

    const sale = await saleOf(db, saleId);
    assert.equal(sale.mode, "avista", "1 parcela é venda à vista");
    assert.equal(sale.installmentCount, 1);
    assert.equal(sale.totalCents, 12_000);
    const active = (await chargesOfSale(db, org, saleId)).filter((charge) => charge.status !== "cancelada");
    assert.equal(active.length, 1, "uma cobrança ativa só");
    assert.equal(active[0].amountCents, 12_000);
    assert.equal(active[0].paidCents, 0);
    assert.equal(created.body?.externalReference, active[0].id, "o Pix de R$ 120,00 é a cobrança que ficou");
  });
});

// ============================================================================
// REQ-P6
// ============================================================================
test("REQ-P6: sem Asaas conectado (modo gestão), as N parcelas ficam registradas para o lojista cobrar manualmente", async (t) => {
  await t.test("produto de R$ 120,00 em 3x: o lojista vê 3 parcelas (total com acréscimo) em aberto (hoje, +30 e +60 dias), sem nada no Asaas, e o comprador cai na página de pagamento manual", async () => {
    const db = await testDatabase();
    const org = await addOrganization(db, "org-p6-gestao");
    await db.update(organizations).set({ pixKey: "pix@lojista.com.br" }).where(eq(organizations.id, org));
    const [empresa] = await db.select().from(organizations).where(eq(organizations.id, org));
    assert.equal(empresa.receivingMode, "gestao", "pré-condição: empresa sem Asaas conectado");
    assert.equal(empresa.asaasWalletId, "");

    const kit = await installmentProduct(db, org, 3);
    const { sale, list, chargeToken } = await buy(db, org, kit, 3);
    assert.equal(sale.mode, "parcelado");
    assert.equal(list.length, 3, "as 3 parcelas foram registradas");
    assert.ok(list.every((charge) => charge.asaasPaymentId === null), "nada foi criado no Asaas");

    // O que o lojista enxerga para cobrar: as 3 parcelas em aberto, com valor e vencimento.
    const receivables = await listReceivables(db, org, TODAY, { lateFineBp: 0, lateInterestMonthlyBp: 0 }, { saleId: sale.id, state: "open" });
    assert.equal(receivables.length, 3, "o lojista vê as 3 parcelas a receber");
    assert.deepEqual(receivables.map((row) => row.dueOn), DUE_3X);
    const expectedParts = splitBalance(cents(totalWith(12_000, 3)), 3);
    assert.deepEqual(receivables.map((row) => row.amountCents), expectedParts);
    assert.deepEqual(receivables.map((row) => row.openCents), expectedParts);
    assert.ok(receivables.every((row) => !row.closed && row.clientName === "Maria Souza"), "em aberto, no nome do comprador");

    // O comprador não paga online: a página mostra como pagar por fora (chave Pix do lojista) a 1ª parcela (com acréscimo), que vence hoje.
    const page = await loadPayPage(db, chargeToken);
    assert.ok(page, "a página de pagamento existe");
    assert.equal(page.online, null, "sem pagamento online no modo gestão");
    assert.equal(page.state, "open");
    assert.equal(page.dueOn, TODAY);
    assert.equal(page.openCents, splitBalance(cents(totalWith(12_000, 3)), 3)[0], "a parcela a pagar é a 1ª do total com acréscimo (a página lê o relógio real, então o total com multa não entra na conta)");
    assert.equal(page.company.pixKey, "pix@lojista.com.br");
  });
});
