import assert from "node:assert/strict";
import test from "node:test";
import { installmentSurchargeCents } from "./asaas-fees";
import { anticipationCents, marginLabel, quoteFees, withdrawalFeeCents } from "./fees";

const MARGIN = { marginBp: 100, marginFixedCents: 50 };

test("Pix de R$ 100 paga R$ 1,99 do Asaas e R$ 0,50 de margem da plataforma (R$ 2,49 no total)", () => {
  const quote = quoteFees({ grossCents: 10_000, method: "pix", ...MARGIN });
  assert.deepEqual([quote.asaasCents, quote.platformCents, quote.netCents], [199, 50, 9_751]);
  assert.equal(quote.lines.length, 2);
  assert.deepEqual(
    quote.lines.map((line) => line.label),
    ["Taxa do Asaas (Pix)", "Margem da plataforma"],
  );
});

test("boleto também soma só R$ 0,50 de margem, qualquer que seja o valor", () => {
  for (const gross of [5_000, 10_000, 250_000]) {
    const quote = quoteFees({ grossCents: gross, method: "boleto", ...MARGIN });
    assert.deepEqual([quote.asaasCents, quote.platformCents], [199, 50]);
    assert.equal(quote.asaasCents + quote.platformCents, 249);
  }
});

test("cartão à vista de R$ 100 paga R$ 0,49 + 2,99% do Asaas e R$ 0,50 + 1% de margem (3,99% + R$ 0,99 no total)", () => {
  const quote = quoteFees({ grossCents: 10_000, method: "cartao", installments: 1, ...MARGIN });
  assert.equal(quote.asaasCents, 49 + 299);
  assert.equal(quote.platformCents, 50 + 100);
  assert.equal(quote.asaasCents + quote.platformCents, 99 + 399);
  assert.equal(quote.anticipationCents, 0);
  assert.equal(quote.netCents, 10_000 - 498);
});

test("a margem usa os valores configurados e ignora o platformFeeBp legado", () => {
  const custom = quoteFees({ grossCents: 20_000, method: "cartao", marginBp: 250, marginFixedCents: 120, platformFeeBp: 1_500 });
  assert.equal(custom.platformCents, 120 + 500);
  const pix = quoteFees({ grossCents: 20_000, method: "pix", marginBp: 250, marginFixedCents: 120, platformFeeBp: 1_500 });
  assert.equal(pix.platformCents, 120, "Pix não leva a parte percentual da margem");
  const legacy = quoteFees({ grossCents: 10_000, method: "pix", platformFeeBp: 150 });
  assert.equal(legacy.platformCents, 50, "quem ainda passa só platformFeeBp recebe a margem padrão (R$ 0,50 + 1%)");
  const zero = quoteFees({ grossCents: 10_000, method: "cartao", marginBp: 0, marginFixedCents: 0 });
  assert.equal(zero.platformCents, 0);
});

test("cartão em 12x antecipado soma a antecipação de 1,70% ao mês pelo prazo médio", () => {
  const quote = quoteFees({ grossCents: 120_000, method: "cartao", installments: 12, anticipate: true, ...MARGIN });
  const asaas = 49 + Math.round((120_000 * 399) / 10_000);
  assert.equal(quote.asaasCents, asaas);
  assert.equal(quote.anticipationCents, anticipationCents(120_000 - asaas, 12));
  assert.equal(quote.platformCents, 50 + 1_200, "R$ 0,50 + 1% de R$ 1.200,00");
  assert.equal(quote.netCents, 120_000 - asaas - quote.anticipationCents - 1_250);
  assert.ok(quote.lines.some((line) => line.label.includes("Antecipação")));
});

test("antecipar à vista custa 1,25% e parcelado usa (N+1)/2 meses", () => {
  assert.equal(anticipationCents(10_000, 1), 125);
  assert.equal(anticipationCents(10_000, 3), 340);
});

test("taxa nunca deixa o líquido negativo", () => {
  assert.equal(quoteFees({ grossCents: 100, method: "pix", ...MARGIN }).netCents, 0);
});

test("os 30 primeiros saques do mês são grátis", () => {
  assert.equal(withdrawalFeeCents(0), 0);
  assert.equal(withdrawalFeeCents(29), 0);
  assert.equal(withdrawalFeeCents(30), 200);
});

test("em valores mínimos a margem e a taxa do Asaas são limitadas ao bruto e as linhas somam o bruto", () => {
  for (const gross of [100, 199, 230, 249]) {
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
});

test("installmentSurchargeCents é finito para qualquer número de parcelas e trunca em 21", () => {
  const at21 = installmentSurchargeCents(10_000, 21);
  assert.ok(Number.isFinite(at21) && at21 > 0);
  for (const n of [22, 100, 1_000_000, Infinity]) assert.equal(installmentSurchargeCents(10_000, n), at21);
  assert.equal(installmentSurchargeCents(10_000, NaN), 0);
});
test("o texto da margem segue o valor configurado em Plataforma", () => {
  assert.equal(marginLabel({ marginBp: 100, marginFixedCents: 50 }), "1% no cartão + R$ 0,50 por cobrança");
  assert.equal(marginLabel({ marginBp: 250, marginFixedCents: 125 }), "2,5% no cartão + R$ 1,25 por cobrança");
  assert.equal(marginLabel({ marginBp: 0, marginFixedCents: 75 }), "R$ 0,75 por cobrança");
  assert.equal(marginLabel({ marginBp: 0, marginFixedCents: 0 }), "sem margem");
});
