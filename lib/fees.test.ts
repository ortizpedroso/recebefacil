import assert from "node:assert/strict";
import test from "node:test";
import { installmentSurchargeCents } from "./asaas-fees";
import { anticipationBreakdown, anticipationCents, marginLabel, maxInstallmentsForMinimum, PRICE_TABLE, quoteFees, saleMinimumError, withdrawalFeeCents } from "./fees";

const MARGIN = { marginBp: 150, marginFixedCents: 100 };

test("Pix de R$ 100 paga R$ 1,99 do processador e R$ 1,00 de margem da plataforma (R$ 2,99 no total)", () => {
  const quote = quoteFees({ grossCents: 10_000, method: "pix", ...MARGIN });
  assert.deepEqual([quote.asaasCents, quote.platformCents, quote.netCents], [199, 100, 9_701]);
  assert.equal(quote.lines.length, 2);
  assert.deepEqual(
    quote.lines.map((line) => line.label),
    ["Taxa de processamento (Pix)", "Taxa da plataforma"],
  );
});

test("boleto também soma só R$ 1,00 de margem, qualquer que seja o valor", () => {
  for (const gross of [5_000, 10_000, 250_000]) {
    const quote = quoteFees({ grossCents: gross, method: "boleto", ...MARGIN });
    assert.deepEqual([quote.asaasCents, quote.platformCents], [199, 100]);
    assert.equal(quote.asaasCents + quote.platformCents, 299);
  }
});

test("cartão à vista de R$ 100 paga R$ 0,49 + 2,99% do processador e R$ 1,00 + 1,5% de margem (4,49% + R$ 1,49 no total)", () => {
  const quote = quoteFees({ grossCents: 10_000, method: "cartao", installments: 1, ...MARGIN });
  assert.equal(quote.asaasCents, 49 + 299);
  assert.equal(quote.platformCents, 100 + 150);
  assert.equal(quote.asaasCents + quote.platformCents, 149 + 449);
  assert.equal(quote.anticipationCents, 0);
  assert.equal(quote.netCents, 10_000 - 598);
});

test("a margem usa os valores configurados e ignora o platformFeeBp legado", () => {
  const custom = quoteFees({ grossCents: 20_000, method: "cartao", marginBp: 250, marginFixedCents: 120, platformFeeBp: 1_500 });
  assert.equal(custom.platformCents, 120 + 500);
  const pix = quoteFees({ grossCents: 20_000, method: "pix", marginBp: 250, marginFixedCents: 120, platformFeeBp: 1_500 });
  assert.equal(pix.platformCents, 120, "Pix não leva a parte percentual da margem");
  const legacy = quoteFees({ grossCents: 10_000, method: "pix", platformFeeBp: 150 });
  assert.equal(legacy.platformCents, 100, "quem ainda passa só platformFeeBp recebe a margem padrão (R$ 1,00 + 1,5%)");
  const zero = quoteFees({ grossCents: 10_000, method: "cartao", marginBp: 0, marginFixedCents: 0 });
  assert.equal(zero.platformCents, 0);
});

test("cartão em 12x antecipado discrimina taxa financeira e taxa da plataforma", () => {
  const quote = quoteFees({ grossCents: 120_000, method: "cartao", installments: 12, anticipate: true, ...MARGIN });
  const asaas = 49 + Math.round((120_000 * 399) / 10_000);
  const platform = 100 + 1_800;
  const breakdown = anticipationBreakdown(120_000 - asaas - platform, 12);
  assert.equal(quote.asaasCents, asaas);
  assert.equal(quote.anticipationFinancialCents, breakdown.financialCents);
  assert.equal(quote.anticipationPlatformCents, breakdown.platformCents);
  assert.equal(quote.anticipationCents, breakdown.totalCents);
  assert.equal(quote.platformCents, platform, "R$ 1,00 + 1,5% de R$ 1.200,00");
  assert.equal(quote.netCents, 120_000 - asaas - quote.anticipationCents - platform);
  assert.deepEqual(
    quote.lines.filter((line) => line.label.startsWith("Antecipação")).map((line) => line.label),
    ["Antecipação: taxa financeira", "Antecipação: taxa da plataforma"],
  );
});

test("exemplo da spec: R$ 297 no cartão, líquido no prazo e antecipado discriminado", () => {
  const quote = quoteFees({ grossCents: 29_700, method: "cartao", installments: 1, anticipate: true, ...MARGIN });
  assert.equal(quote.netCents + quote.anticipationCents, 28_217);
  assert.equal(quote.anticipationFinancialCents, 353);
  assert.equal(quote.anticipationPlatformCents, 141);
  assert.equal(quote.netCents, 27_723);
});

test("toda cotação carrega versão, vigência e prazo da tabela única", () => {
  const pix = quoteFees({ grossCents: 10_000, method: "pix", ...MARGIN });
  assert.equal(pix.priceTableVersion, PRICE_TABLE.version);
  assert.equal(pix.priceTableEffectiveFrom, PRICE_TABLE.effectiveFrom);
  assert.equal(pix.settlementDays, 0);
  assert.equal(quoteFees({ grossCents: 10_000, method: "boleto", ...MARGIN }).settlementDays, 1);
  assert.equal(quoteFees({ grossCents: 10_000, method: "cartao", ...MARGIN }).settlementDays, 32);
  assert.ok(PRICE_TABLE.platform.withdrawalPixCents === 0 && PRICE_TABLE.platform.withdrawalPixMinCents === 100);
});

test("antecipar à vista custa 1,25% e parcelado usa (N+1)/2 meses", () => {
  assert.equal(anticipationCents(10_000, 1), 125);
  assert.equal(anticipationCents(10_000, 3), 340);
});

test("taxa nunca deixa o líquido negativo", () => {
  assert.equal(quoteFees({ grossCents: 100, method: "pix", ...MARGIN }).netCents, 0);
});

test("saque por Pix é grátis sem limite mensal", () => {
  assert.equal(withdrawalFeeCents(0), 0);
  assert.equal(withdrawalFeeCents(30), 0);
  assert.equal(withdrawalFeeCents(1_000), 0);
});

test("em valores mínimos a margem e a taxa do Asaas são limitadas ao bruto e as linhas somam o bruto", () => {
  for (const gross of [100, 199, 230, 299]) {
    const q = quoteFees({ grossCents: gross, method: "pix", ...MARGIN });
    assert.equal(q.asaasCents + q.platformCents + q.netCents, gross);
    assert.ok(q.platformCents >= 0 && q.platformCents <= gross - q.asaasCents);
    assert.equal(q.lines[0].cents, q.asaasCents);
    assert.equal(q.lines.at(-1)?.cents, q.platformCents);
    assert.equal(q.lines.reduce((sum, line) => sum + line.cents, 0) + q.netCents, gross + q.netCents);
  }
  const tiny = quoteFees({ grossCents: 100, method: "pix", ...MARGIN });
  assert.deepEqual([tiny.asaasCents, tiny.platformCents, tiny.netCents], [100, 0, 0]);
  const edge = quoteFees({ grossCents: 230, method: "pix", ...MARGIN });
  assert.deepEqual([edge.asaasCents, edge.platformCents, edge.netCents], [199, 31, 0]);
  const debit = quoteFees({ grossCents: 10_000, method: "debito" });
  assert.deepEqual([debit.asaasCents, debit.platformCents, debit.asaasCents + debit.platformCents, debit.settlementDays], [224, 249, 473, 1], "débito fecha 3,39% + R$ 1,34");
  assert.equal(saleMinimumError(1989), "A venda mínima é de R$ 19,90.");
  assert.equal(saleMinimumError(1990), null);
  assert.equal(maxInstallmentsForMinimum(1990, 12), 1);
  assert.equal(maxInstallmentsForMinimum(10_000, 12), 10);
});

test("installmentSurchargeCents é finito para qualquer número de parcelas e trunca em 21", () => {
  const at21 = installmentSurchargeCents(10_000, 21);
  assert.ok(Number.isFinite(at21) && at21 > 0);
  for (const n of [22, 100, 1_000_000, Infinity]) assert.equal(installmentSurchargeCents(10_000, n), at21);
  assert.equal(installmentSurchargeCents(10_000, NaN), 0);
});
test("o texto da margem segue o valor configurado em Plataforma", () => {
  assert.equal(marginLabel({ marginBp: 150, marginFixedCents: 100 }), "1,5% no cartão + R$ 1,00 por cobrança");
  assert.equal(marginLabel({ marginBp: 250, marginFixedCents: 125 }), "2,5% no cartão + R$ 1,25 por cobrança");
  assert.equal(marginLabel({ marginBp: 0, marginFixedCents: 75 }), "R$ 0,75 por cobrança");
  assert.equal(marginLabel({ marginBp: 0, marginFixedCents: 0 }), "sem margem");
});
