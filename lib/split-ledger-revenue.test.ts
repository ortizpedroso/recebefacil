// Reconciliação numérica do cartão parcelado com antecipação: split (o que o Asaas manda ao lojista),
// ledger financeiro (o extrato do lojista) e receita da plataforma (o livro do dono) sobre a MESMA venda.
//
// ATENÇÃO — este teste documenta uma divergência real, não um fechamento:
// na venda de R$ 300,00 em 3x abaixo, o split manda R$ 271,06 ao lojista, mas o ledger soma líquido de
// R$ 280,56 (R$ 9,50 a mais) e a receita da plataforma anota R$ 198,69 para a plataforma quando o
// esperado é R$ 17,98. As causas estão reconciliadas centavo a centavo nas asserções:
//  1. o ledger lança cada parcela sem a antecipação (R$ 12,48 fora do extrato) e repete as taxas
//     fixas por parcela (2 × (R$ 0,49 + R$ 1,00) = R$ 2,98 a mais de taxa): 12,48 − 2,98 = 9,50;
//  2. a leitura do split divide o totalFixedValue pelo número de parcelas (lib/asaas.ts, splitTotal),
//     então a receita credita só 1/3 do repasse ao lojista e o resto cai como receita da plataforma.
// Quando isso for corrigido, as asserções marcadas como divergência devem virar igualdade direta
// (ledger líquido == split; receita da plataforma == margem + antecipação).
process.env.RECEBEFACIL_SECRET = "p".repeat(40);

import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { splitFor, startCheckout } from "./asaas-checkout";
import { handleAsaasWebhook } from "./asaas-webhook";
import type { DB } from "./db";
import { quoteFees } from "./fees";
import { listFinancialEntries } from "./financial-ledger";
import { createSale } from "./ledger";
import { cents } from "./money";
import { charges, platformEntries } from "./schema";
import { configurePlatform, fakeAsaas, integratedCharge, type FakeAsaas } from "./test-asaas";
import { saleInput, testDatabase } from "./test-support";
import { insertCatalog } from "./tenant";

const NOW = new Date("2026-11-17T15:00:00Z");
const TODAY = "2026-11-17";
const MARGIN = { marginBp: 150, marginFixedCents: 100 };

let shared: ReturnType<typeof testDatabase> | undefined;
let configured: Promise<string> | undefined;
async function database() {
  shared ??= testDatabase();
  const db = await shared;
  configured ??= configurePlatform(db);
  return { db, token: await configured };
}

// O Asaas de mentira só entende `value`: a compra parcelada manda totalValue, e o invólucro traduz
// para a 1ª parcela, como a API real faz na criação (mesmo truque de asaas-installment-settle.test).
function installmentAwareFetch(fake: FakeAsaas): typeof fetch {
  return (async (input: URL | string | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if ((init?.method ?? "GET").toUpperCase() === "POST" && url.pathname.replace(/^\/v3/, "") === "/payments" && init?.body) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      const count = Number(body.installmentCount ?? 1);
      if (body.value === undefined && count > 1) return fake.fetch(input, { ...init, body: JSON.stringify({ ...body, value: Number(body.totalValue) / count }) });
    }
    return fake.fetch(input, init);
  }) as typeof fetch;
}

test("split parcelado é exatamente o líquido da cotação com antecipação, em qualquer faixa de parcelas", () => {
  for (const [grossCents, installments] of [[10_000, 2], [30_000, 3], [120_000, 6], [120_000, 12], [210_000, 21]] as const) {
    const quote = quoteFees({ grossCents, method: "cartao", installments, anticipate: true, ...MARGIN });
    // Decomposição fechada do bruto: lojista + processamento + margem + antecipação (financeira e da plataforma).
    assert.equal(
      quote.netCents + quote.asaasCents + quote.platformCents + quote.anticipationFinancialCents + quote.anticipationPlatformCents,
      grossCents,
      `${grossCents} em ${installments}x: a cotação fecha o bruto`,
    );
    assert.deepEqual(
      splitFor("w", { grossCents, method: "cartao", installments, ...MARGIN }),
      [{ walletId: "w", totalFixedValue: quote.netCents / 100 }],
      `${grossCents} em ${installments}x: o split manda o líquido cotado, nem um centavo a mais ou a menos`,
    );
  }
});

test("R$ 300,00 em 3x: split × ledger × receita da plataforma, com a divergência reconciliada ao centavo", async () => {
  const { db, token } = await database();
  const { org, client } = await integratedCharge(db, "org-reconciliacao-3x", { dueOn: TODAY });
  const productId = await insertCatalog(db, org, { kind: "produto", name: "Kit Skincare Completo", description: "Rotina completa", category: "cosméticos", sku: "", priceCents: cents(30_000), stockQuantity: 5 });
  const saleId = await createSale(db, org, saleInput(client, {
    soldOn: TODAY,
    mode: "parcelado",
    installmentCount: 3,
    firstDue: TODAY,
    periodicity: "mensal",
    method: "Cartão",
    source: "link",
    items: [{ catalogItemId: productId, description: "Kit Skincare Completo", kind: "produto", quantity: 1, unitCents: cents(30_000) }],
  }));
  const list = (await db.select().from(charges).where(eq(charges.saleId, saleId))).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  assert.deepEqual(list.map((row) => row.amountCents), [10_000, 10_000, 10_000]);

  const fake = fakeAsaas({ idPrefix: "rec_" });
  await startCheckout(db, { chargeId: list[0].id, method: "cartao" }, { fetch: installmentAwareFetch(fake), now: NOW });
  const paymentId = (await db.select().from(charges).where(eq(charges.id, list[0].id)))[0].asaasPaymentId ?? "";
  assert.ok(paymentId);

  // 1) Split: R$ 300,00 − R$ 10,96 (processamento 3,49% + R$ 0,49) − R$ 5,50 (margem 1,5% + R$ 1,00)
  //    − R$ 12,48 de antecipação (R$ 9,64 financeira + R$ 2,84 da plataforma) = R$ 271,06 ao lojista.
  const quote = quoteFees({ grossCents: 30_000, method: "cartao", installments: 3, anticipate: true, ...MARGIN });
  assert.deepEqual(
    { asaas: quote.asaasCents, platform: quote.platformCents, anticipationFinancial: quote.anticipationFinancialCents, anticipationPlatform: quote.anticipationPlatformCents, net: quote.netCents },
    { asaas: 1_096, platform: 550, anticipationFinancial: 964, anticipationPlatform: 284, net: 27_106 },
  );
  const remote = fake.payments.get(paymentId)!;
  assert.deepEqual(remote.split, [{ walletId: "wallet-loja", totalFixedValue: 271.06 }]);
  const splitCents = Math.round((remote.split[0].totalFixedValue ?? 0) * 100);
  assert.equal(splitCents, quote.netCents);

  // O Asaas confirma: uma cobrança só, valor total, netValue só depois da taxa de processamento
  // (R$ 300,00 − R$ 10,96 = R$ 289,04; a antecipação financeira não entra no netValue).
  remote.value = 300;
  remote.installmentCount = 3;
  remote.netValue = 289.04;
  fake.settle(paymentId, "CONFIRMED", TODAY);
  const request = new Request("http://localhost/api/webhooks/asaas", {
    method: "POST",
    headers: { "content-type": "application/json", "asaas-access-token": token },
    body: JSON.stringify({ id: "evt_reconciliacao_3x", event: "PAYMENT_CONFIRMED", payment: { id: paymentId } }),
  });
  const response = await handleAsaasWebhook(request, { db, fetch: fake.fetch, now: NOW });
  assert.equal(response.status, 200);

  // 2) Ledger do lojista: um lançamento por parcela, cada um fecha (bruto = taxas + líquido)…
  const entries = (await listFinancialEntries(db, org)).filter((entry) => entry.kind === "recebimento");
  assert.equal(entries.length, 3);
  for (const entry of entries) {
    assert.equal(entry.grossCents, 10_000);
    assert.equal(entry.processorFeeCents + entry.platformFeeCents + entry.netCents, entry.grossCents);
  }
  const sum = (pick: (entry: (typeof entries)[number]) => number) => entries.reduce((total, entry) => total + pick(entry), 0);
  const ledger = { gross: sum((e) => e.grossCents), processor: sum((e) => e.processorFeeCents), platform: sum((e) => e.platformFeeCents), net: sum((e) => e.netCents) };
  assert.equal(ledger.gross, 30_000, "o bruto do ledger é o bruto da venda");
  // …mas as taxas não são as da venda: sem antecipação e com taxa fixa repetida por parcela.
  assert.deepEqual(ledger, { gross: 30_000, processor: 1_194, platform: 750, net: 28_056 });
  assert.equal(ledger.processor - quote.asaasCents, 2 * 49, "processamento: R$ 0,49 fixo cobrado 3× em vez de 1×");
  assert.equal(ledger.platform - quote.platformCents, 2 * 100, "margem: R$ 1,00 fixo cobrado 3× em vez de 1×");
  // DIVERGÊNCIA 1: o extrato promete R$ 9,50 a mais do que o split manda ao lojista.
  assert.equal(ledger.net - splitCents, 950);
  assert.equal(ledger.net - splitCents, quote.anticipationCents - 2 * (49 + 100), "antecipação fora do ledger, menos as taxas fixas repetidas");

  // 3) Receita da plataforma: uma entrada, com os valores lidos do Asaas.
  const [revenue] = await db.select().from(platformEntries).where(eq(platformEntries.asaasPaymentId, paymentId));
  assert.ok(revenue);
  assert.equal(revenue.kind, "margem");
  assert.equal(revenue.grossCents, 30_000);
  assert.equal(revenue.asaasFeeCents, quote.asaasCents, "a taxa lida do Asaas é a taxa de processamento cotada");
  assert.equal(revenue.grossCents, revenue.asaasFeeCents + revenue.merchantCents + revenue.platformCents, "a entrada fecha internamente");
  // O esperado para a plataforma é margem + antecipação inteira (a parte financeira ela repassa ao Asaas):
  const expectedPlatform = quote.platformCents + quote.anticipationCents;
  assert.equal(expectedPlatform, 1_798);
  assert.equal(revenue.grossCents - revenue.asaasFeeCents - splitCents, expectedPlatform, "bruto − processamento − split = o que fica na conta da plataforma");
  // DIVERGÊNCIA 2: só 1/3 do split é creditado ao lojista (totalFixedValue ÷ parcelas na leitura),
  // então a receita da plataforma fica inflada em exatamente os outros 2/3 do repasse.
  assert.equal(revenue.merchantCents, 9_035);
  assert.equal(revenue.platformCents, 19_869);
  assert.equal(revenue.platformCents - expectedPlatform, splitCents - revenue.merchantCents);
  assert.equal(revenue.platformCents - expectedPlatform, 18_071);
});
