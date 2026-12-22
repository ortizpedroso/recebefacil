// Testes de aceite das TAXAS DO ASAAS E DO ACRÉSCIMO DE PARCELAMENTO NO LINK: REQ-T1 a REQ-T4, um para cada premissa da spec.
//
//   Premissa 1  REQ-T1  Tabela oficial: Pix R$ 1,99 fixo; boleto R$ 1,99 fixo; cartão R$ 0,49 fixo + 2,99% à vista, 3,49% de 2 a 6 parcelas,
//                       3,99% de 7 a 12, 4,29% de 13 a 21. Antecipação 1,25% ao mês à vista e 1,70% ao mês no parcelado.
//   Premissa 2  REQ-T2  No link, quem parcela o cartão paga um acréscimo igual ao custo real do Asaas: o delta do percentual de processamento
//                       (parcelado menos à vista) mais a antecipação do parcelado (1,70% ao mês x média dos prazos das parcelas).
//                       O lojista recebe o mesmo líquido de uma venda à vista.
//                       Referência (R$ 100,00, margem default 100 bp + R$ 0,50, tolerância de 1 centavo): 2x R$ 2,10; 6x R$ 6,93; 7x R$ 8,78; 12x R$ 15,70.
//                       O líquido equalizado é o COMPLETO: inclui a margem da plataforma (R$ 0,50 + 1% do total no cartão), que cresce com o acréscimo.
//   Premissa 3  REQ-T3  À vista (1 parcela) não tem acréscimo. Pix não tem acréscimo.
//   Premissa 4  REQ-T4  O valor total parcelado e as N parcelas saem do preço base mais o acréscimo.
//
// Regra da casa: o valor esperado sai da premissa, nunca de uma execução do código.
// Quem implementa não edita, apaga nem afrouxa este arquivo.
//
// CONTRATO ASSUMIDO (a spec não nomeia estes símbolos; os nomes ficam todos aqui para ajustar em um lugar só):
//
//   lib/asaas-fees.ts   (módulo NOVO)                                                                           (REQ-T1, T2, T3)
//     cardFeeBp(parcelas: number): number
//         Percentual de processamento do cartão, em pontos-base, para 1 a 21 parcelas: 299, 349, 399 ou 429.
//         Tem que ler a mesma tabela de lib/fees.ts (ASAAS_FEES / cardTier), sem uma segunda cópia dos números.
//     installmentSurchargeCents(baseCents: number, parcelas: number): number
//         Acréscimo, em centavos inteiros, que o comprador paga ao parcelar o cartão em `parcelas` sobre o preço base.
//         1 parcela devolve 0.
//
//   lib/pay-buyer.ts  submitBuyerForm(db, { ...BuyerInput, installments }, ctx)                                  (REQ-T2, T4)
//     Venda de link com N > 1: sales.totalCents = preço base + acréscimo; as N cobranças somam esse total e
//     seguem a regra da casa de lib/money.ts (splitBalance: o resto de centavos fica na 1ª parcela).
//     Venda de 1 parcela: total = preço base, uma cobrança.
//
//   components/product-forms.tsx / app/pagar/[token]/page.tsx  O seletor <select name="installments"> mostra, em "Nx de R$ ...",
//     as parcelas calculadas sobre o total COM acréscimo (hoje calcula sobre o preço base).                      (REQ-T4)
//
//   lib/asaas-checkout.ts  startCheckout(db, { chargeId, method }, deps)                                         (REQ-T3, T4)
//     - cartão em venda de link de N parcelas: o Asaas recebe installmentCount = N e o total COM acréscimo;
//     - Pix em venda de link de N > 1 parcelas: o Pix é à vista e cobra só o PREÇO BASE, sem o acréscimo. A venda colapsada
//       fica à vista com total = preço base (hoje o colapso reaproveita sales.totalCents; com o acréscimo gravado, ele
//       passaria a cobrar o acréscimo no Pix).
//
// NOTA (parcelamento existente): lib/installments.acceptance.test.ts (REQ-P4, REQ-P5, REQ-P6) afirma hoje total = preço base
// em venda de link parcelada. A spec das taxas muda essa regra para o cartão parcelado: aquele arquivo precisa ser
// revisto por quem escreve a régua, não pelo implementador.
//
// Onde a feature ainda não existe, o teste falha com "FEATURE AUSENTE" (módulo ou função que falta) ou na asserção do valor.
process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { and, eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { startCheckout } from "./asaas-checkout";
import { getDb, type DB } from "./db";
import { ASAAS_FEES, cardTier, quoteFees } from "./fees";
import { cents, splitBalance } from "./money";
import { submitBuyerForm } from "./pay-buyer";
import { charges, sales } from "./schema";
import { signToken, verifyToken } from "./secret";
import { configurePlatform, fakeAsaas, integratedCharge, type FakeAsaas } from "./test-asaas";
import { testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

// O banco global (getDb) é o que a página pública lê. Fica numa pasta temporária.
process.env.RECEBEFACIL_DATA = mkdtempSync(join(tmpdir(), "recebefacil-asaas-fees-"));

const NOW = new Date("2026-11-17T15:00:00Z"); // 17/11/2026 em America/Sao_Paulo
const CPF = "390.533.447-05"; // CPF válido
const WHATSAPP = "(92) 98888-1111";
const BASE = 10_000; // preço base de referência: R$ 100,00

// Acréscimo de referência para R$ 100,00 (premissa 2), em centavos: parcelas -> acréscimo. Tolerância de 1 centavo.
const SURCHARGE: Record<number, number> = { 2: 211, 6: 689, 7: 875, 12: 1_561 };
const BUY_SURCHARGE: Record<number, number> = { 2: 211, 6: 689, 7: 875, 10: 1_276 }; // compra respeita parcela mínima de R$ 10,00

// ---------- contrato do módulo que ainda não existe ----------
type AsaasFeesModule = {
  cardFeeBp: (parcelas: number) => number;
  installmentSurchargeCents: (baseCents: number, parcelas: number) => number;
};

async function loadFees(): Promise<AsaasFeesModule> {
  let loaded: Record<string, unknown>;
  try {
    loaded = (await import("./asaas-fees")) as Record<string, unknown>;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") assert.fail("FEATURE AUSENTE (REQ-T1/T2/T3): o módulo lib/asaas-fees.ts não existe.");
    throw error;
  }
  assert.equal(typeof loaded.cardFeeBp, "function", "FEATURE AUSENTE (REQ-T1): lib/asaas-fees.ts não exporta cardFeeBp().");
  assert.equal(typeof loaded.installmentSurchargeCents, "function", "FEATURE AUSENTE (REQ-T2): lib/asaas-fees.ts não exporta installmentSurchargeCents().");
  return loaded as unknown as AsaasFeesModule;
}

// ---------- apoio ----------
const within = (actual: number, expected: number, tolerance: number) => Math.abs(actual - expected) <= tolerance;

async function integratedOrg(db: DB, id: string): Promise<string> {
  return (await integratedCharge(db, id)).org; // lojista ligado ao Asaas, em dia com o plano
}

// Produto de R$ 100,00 que parcela em até 12x.
const productOf = (db: DB, org: string) =>
  insertCatalog(db, org, { kind: "produto", name: "Sérum Facial Vitamina C", description: "Sérum com vitamina C", category: "cosméticos", sku: "", priceCents: cents(BASE), stockQuantity: null, maxInstallments: 12 });

let ipSequence = 0;
const nextIp = () => `ip-taxas-${(ipSequence += 1)}`; // o limite de envios é por IP: cada pedido usa o seu

async function buy(db: DB, productId: string, installments?: number) {
  const input = { nome: "Maria Souza", whatsapp: WHATSAPP, document: CPF, catalogItemId: productId, ...(installments === undefined ? {} : { installments }) };
  const result = await submitBuyerForm(db, input, { ip: nextIp(), now: NOW });
  if (!result.ok) assert.fail(`a compra foi recusada: ${JSON.stringify(result)}`);
  const chargeId = verifyToken(result.chargeToken) ?? "";
  const [first] = await db.select().from(charges).where(eq(charges.id, chargeId));
  assert.ok(first?.saleId, "o chargeToken aponta para uma cobrança de venda");
  const [sale] = await db.select().from(sales).where(eq(sales.id, first.saleId));
  const list = (await db.select().from(charges).where(and(eq(charges.organizationId, sale.organizationId), eq(charges.saleId, sale.id)))).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  return { chargeId, sale, list };
}

// O Asaas de mentira só entende `value`. Na API real, a compra parcelada manda installmentCount com totalValue ou installmentValue.
// O invólucro traduz isso sem esconder nenhum campo que o código enviou (mesmo recurso de installments.acceptance.test.ts).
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
const totalSent = (body: Record<string, unknown> | null | undefined) =>
  body?.totalValue !== undefined ? Number(body.totalValue) : body?.installmentValue !== undefined ? Number(body.installmentValue) * installmentsSent(body) : body?.value !== undefined ? Number(body.value) : undefined;

let shared: ReturnType<typeof testDatabase> | undefined;
let configured: Promise<string> | undefined;
async function platformDatabase() {
  shared ??= testDatabase();
  const db = await shared;
  configured ??= configurePlatform(db);
  await configured;
  return db;
}

async function openPayPage(token: string): Promise<string> {
  const { default: Page } = await import("../app/pagar/[token]/page");
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ token }) }));
}
const plain = (html: string) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
function installmentOptions(html: string): { value: string; label: string }[] | null {
  const select = /<select[^>]*name="installments"[^>]*>([\s\S]*?)<\/select>/.exec(html);
  if (!select) return null;
  return [...select[1].matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((option) => ({ value: /value="([^"]*)"/.exec(option[1])?.[1] ?? "", label: plain(option[2]) }));
}
// "6x de R$ 17,58 (a 1ª de R$ 17,62)" -> 1758: o valor da parcela comum, em centavos.
const regularInstallmentCents = (label: string): number | null => {
  const match = /de R\$\s*([\d.]+),(\d{2})/.exec(label);
  return match ? Number(match[1].replace(/\./g, "")) * 100 + Number(match[2]) : null;
};

// ============================================================================
// REQ-T1
// ============================================================================
test("REQ-T1: a tabela oficial do Asaas: Pix e boleto R$ 1,99; cartão R$ 0,49 + 2,99% / 3,49% / 3,99% / 4,29% por faixa; antecipação 1,25% e 1,70% ao mês", async (t) => {
  await t.test("Pix e boleto custam R$ 1,99 fixos; cartão R$ 0,49 fixos; antecipação 1,25% ao mês à vista e 1,70% no parcelado (tabela que já existe em lib/fees.ts)", () => {
    assert.equal(ASAAS_FEES.pixCents, 199, "Pix R$ 1,99");
    assert.equal(ASAAS_FEES.boletoCents, 199, "boleto R$ 1,99");
    assert.ok(ASAAS_FEES.card.every((tier) => tier.fixedCents === 49), "cartão: R$ 0,49 fixos em toda faixa");
    assert.equal(ASAAS_FEES.anticipation.cashMonthlyBp, 125, "antecipação à vista 1,25% ao mês");
    assert.equal(ASAAS_FEES.anticipation.installmentMonthlyBp, 170, "antecipação no parcelado 1,70% ao mês");
    assert.equal(quoteFees({ grossCents: BASE, method: "pix", platformFeeBp: 0 }).asaasCents, 199, "Dado Pix de R$ 100,00, Então o Asaas cobra R$ 1,99");
    assert.equal(quoteFees({ grossCents: BASE, method: "boleto", platformFeeBp: 0 }).asaasCents, 199, "Dado boleto de R$ 100,00, Então o Asaas cobra R$ 1,99");
  });

  await t.test("cardFeeBp(parcelas) devolve 299 à vista, 349 de 2 a 6, 399 de 7 a 12 e 429 de 13 a 21, inclusive nas bordas das faixas", async () => {
    const { cardFeeBp } = await loadFees();
    const expected: [number, number][] = [
      [1, 299],
      [2, 349],
      [3, 349],
      [6, 349],
      [7, 399],
      [9, 399],
      [12, 399],
      [13, 429],
      [18, 429],
      [21, 429],
    ];
    for (const [parcelas, bp] of expected) assert.equal(cardFeeBp(parcelas), bp, `cartão em ${parcelas}x cobra ${bp / 100}% de processamento`);
  });

  await t.test("cardFeeBp lê a mesma tabela de lib/fees.ts em todas as parcelas de 1 a 21 (uma fonte de verdade só)", async () => {
    const { cardFeeBp } = await loadFees();
    for (let parcelas = 1; parcelas <= 21; parcelas += 1) assert.equal(cardFeeBp(parcelas), cardTier(parcelas).bp, `${parcelas}x`);
  });
});

// ============================================================================
// REQ-T2
// ============================================================================
test("REQ-T2: o acréscimo do cartão parcelado cobre o delta de processamento mais a antecipação de 2,20% ao mês (1,70% financeira + 0,50% da plataforma); R$ 100,00: 2x R$ 2,11, 6x R$ 6,89, 7x R$ 8,75, 12x R$ 15,61", async (t) => {
  await t.test("installmentSurchargeCents(R$ 100,00, N) dá R$ 2,11 em 2x, R$ 6,89 em 6x, R$ 8,75 em 7x e R$ 15,61 em 12x (tolerância de 1 centavo)", async () => {
    const { installmentSurchargeCents } = await loadFees();
    for (const [parcelas, expected] of Object.entries(SURCHARGE)) {
      const actual = installmentSurchargeCents(BASE, Number(parcelas));
      assert.ok(Number.isInteger(actual), `${parcelas}x: o acréscimo é em centavos inteiros, veio ${actual}`);
      assert.ok(within(actual, expected, 1), `Dado R$ 100,00 em ${parcelas}x, Então o acréscimo é R$ ${(expected / 100).toFixed(2).replace(".", ",")} (±1 centavo), veio ${actual} centavos`);
    }
  });

  await t.test("o acréscimo cresce com as parcelas e dá um salto na passagem de 6x para 7x (a faixa de processamento sobe de 3,49% para 3,99%)", async () => {
    const { installmentSurchargeCents } = await loadFees();
    const values = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((parcelas) => installmentSurchargeCents(BASE, parcelas));
    assert.ok(values.every((value, index) => index === 0 || value > values[index - 1]), `estritamente crescente de 2x a 12x, veio ${values}`);
    // Referência: 6x R$ 6,89 e 7x R$ 8,75. O 7x custa R$ 1,86 a mais, mais que os ~R$ 1,36 de uma parcela a mais dentro da mesma faixa.
    const jump = installmentSurchargeCents(BASE, 7) - installmentSurchargeCents(BASE, 6);
    const step = installmentSurchargeCents(BASE, 6) - installmentSurchargeCents(BASE, 5);
    assert.ok(jump > step, `o salto 6x->7x (${jump}) é maior que o degrau 5x->6x (${step}), por causa do delta de processamento`);
  });

  await t.test("o acréscimo é aproximadamente proporcional ao preço base: R$ 200,00 em 2x e em 12x fica perto do dobro de R$ 100,00 (tolerância de 30 centavos)", async () => {
    const { installmentSurchargeCents } = await loadFees();
    for (const parcelas of [2, 12]) {
      const actual = installmentSurchargeCents(2 * BASE, parcelas);
      assert.ok(within(actual, 2 * SURCHARGE[parcelas], 30), `${parcelas}x sobre R$ 200,00: esperado ${2 * SURCHARGE[parcelas]} (±30), veio ${actual}`);
    }
  });
});

// ============================================================================
// REQ-T3
// ============================================================================
test("REQ-T3: à vista (1 parcela) não tem acréscimo; Pix não tem acréscimo", async (t) => {
  await t.test("installmentSurchargeCents com 1 parcela é zero, para qualquer preço", async () => {
    const { installmentSurchargeCents } = await loadFees();
    for (const base of [BASE, 4_999, 120_000]) assert.equal(installmentSurchargeCents(base, 1), 0, `R$ ${base / 100} à vista: sem acréscimo`);
  });

  await t.test("compra de R$ 100,00 à vista no link (1 explícito e omitido): total R$ 100,00 e uma cobrança de R$ 100,00", async () => {
    const db = await testDatabase();
    const org = await integratedOrg(db, "org-t3-avista");
    const product = await productOf(db, org);
    for (const installments of [1, undefined]) {
      const { sale, list } = await buy(db, product, installments);
      assert.equal(sale.totalCents, BASE, "Dado R$ 100,00 à vista, Então o total é R$ 100,00 (sem acréscimo)");
      assert.equal(sale.installmentCount, 1);
      assert.deepEqual(list.map((charge) => charge.amountCents), [BASE]);
    }
  });

  await t.test("Pix numa compra de R$ 100,00 escolhida em 10x: a venda parcelada tem o acréscimo, mas o Pix cobra R$ 100,00 (sem acréscimo) e a venda colapsa à vista de R$ 100,00", async () => {
    const db = await platformDatabase();
    const org = await integratedOrg(db, "org-t3-pix");
    const product = await productOf(db, org);
    const { chargeId, sale: parceled } = await buy(db, product, 10);
    // Pré-condição: a compra em 10x carrega o acréscimo (R$ 12,76). Sem isso, "o Pix não paga acréscimo" não prova nada.
    assert.equal(parceled.mode, "parcelado");
    assert.ok(within(parceled.totalCents, BASE + BUY_SURCHARGE[10], 1), `pré-condição: o total de 10x é R$ 112,76 (±1 centavo), veio ${parceled.totalCents}`);

    const fake = fakeAsaas();
    const view = await startCheckout(db, { chargeId, method: "pix" }, { fetch: installmentAwareFetch(fake), now: NOW });
    assert.equal(view.kind, "pix");
    if (view.kind !== "pix") return;
    assert.equal(view.valueCents, BASE, "o Pix é o preço base, R$ 100,00");
    const [created] = fake.callsTo("POST", /^\/payments$/);
    assert.equal(created.body?.billingType, "PIX");
    assert.equal(created.body?.value, 100, "o Asaas recebe PIX de R$ 100,00");
    assert.equal(installmentsSent(created.body), 1, "Pix nunca vai parcelado");

    const [after] = await db.select().from(sales).where(eq(sales.id, parceled.id));
    assert.equal(after.mode, "avista");
    assert.equal(after.totalCents, BASE, "a venda que ficou é à vista, sem o acréscimo");
    const active = (await db.select().from(charges).where(eq(charges.saleId, parceled.id))).filter((charge) => charge.status !== "cancelada");
    assert.deepEqual(active.map((charge) => charge.amountCents), [BASE], "uma cobrança ativa de R$ 100,00");
  });
});

// ============================================================================
// REQ-T4
// ============================================================================
test("REQ-T4: o total parcelado e as N parcelas saem do preço base mais o acréscimo (R$ 100,00: 2x R$ 102,11, 6x R$ 106,89, 7x R$ 108,75, 10x R$ 112,76)", async (t) => {
  await t.test("submitBuyerForm de R$ 100,00 em 2x, 6x, 7x e 10x grava o total com acréscimo e N cobranças que somam esse total, o resto de centavos na 1ª", async () => {
    const db = await testDatabase();
    const org = await integratedOrg(db, "org-t4-total");
    const product = await productOf(db, org);
    for (const [parcelas, surcharge] of Object.entries(BUY_SURCHARGE)) {
      const count = Number(parcelas);
      const { sale, list } = await buy(db, product, count);
      assert.equal(sale.mode, "parcelado", `${count}x`);
      assert.equal(sale.installmentCount, count);
      assert.ok(within(sale.totalCents, BASE + surcharge, 1), `Dado R$ 100,00 em ${count}x, Então o total é R$ ${((BASE + surcharge) / 100).toFixed(2).replace(".", ",")} (±1 centavo), veio ${sale.totalCents} centavos`);
      assert.equal(list.length, count, `${count} cobranças`);
      assert.deepEqual(
        list.map((charge) => charge.amountCents),
        splitBalance(cents(sale.totalCents), count),
        `${count}x: as parcelas dividem o total com o acréscimo; o resto de centavos fica na 1ª, como em splitBalance`,
      );
      assert.equal(list.reduce((sum, charge) => sum + charge.amountCents, 0), sale.totalCents, "as parcelas somam o total");
    }
  });

  await t.test("cartão em 10x de R$ 100,00: o processador recebe CREDIT_CARD, installmentCount 10 e o total de R$ 112,76 (±1 centavo)", async () => {
    const db = await platformDatabase();
    const org = await integratedOrg(db, "org-t4-cartao");
    const product = await productOf(db, org);
    const { chargeId, sale } = await buy(db, product, 10);
    assert.ok(within(sale.totalCents, BASE + BUY_SURCHARGE[10], 1), `pré-condição: o total de 10x é R$ 112,76, veio ${sale.totalCents}`);

    const fake = fakeAsaas();
    const view = await startCheckout(db, { chargeId, method: "cartao" }, { fetch: installmentAwareFetch(fake), now: NOW });
    assert.equal(view.kind, "card");
    const [created] = fake.callsTo("POST", /^\/payments$/);
    assert.equal(created.body?.billingType, "CREDIT_CARD");
    assert.equal(installmentsSent(created.body), 10);
    const total = totalSent(created.body);
    assert.ok(total !== undefined && within(Math.round(total * 100), BASE + BUY_SURCHARGE[10], 1), `o processador cobra R$ 112,76 (±1 centavo) no cartão, recebeu ${total}`);
  });

  await t.test("a página do link de R$ 100,00 oferece 2x e 10x com as parcelas calculadas sobre o total com acréscimo, não sobre R$ 100,00", async () => {
    const db = await getDb();
    const org = await integratedOrg(db, "org-t4-pagina");
    const product = await productOf(db, org);
    const options = installmentOptions(await openPayPage(signToken(`produto:${product}`)));
    assert.ok(options, "a página do produto tem o seletor de parcelas");
    const byValue = new Map(options.map((option) => [option.value, option.label]));
    assert.match(byValue.get("1") ?? "", /100,00/, "1x: R$ 100,00, sem acréscimo");
    for (const [parcelas, surcharge] of Object.entries(BUY_SURCHARGE).filter(([parcelas]) => ["2", "10"].includes(parcelas))) {
      const count = Number(parcelas);
      const label = byValue.get(parcelas);
      assert.ok(label, `a página oferece ${count}x`);
      const regular = regularInstallmentCents(label);
      assert.ok(regular !== null, `o rótulo de ${count}x traz o valor da parcela: "${label}"`);
      assert.ok(within(regular * count, BASE + surcharge, count + 1), `${count}x: parcela de ${regular} centavos x ${count} deve dar R$ ${((BASE + surcharge) / 100).toFixed(2).replace(".", ",")} (rótulo "${label}"); sem acréscimo daria R$ 100,00`);
    }
  });
});
