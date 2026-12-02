// Repro adversarial: taxas, margem, acréscimo e split. Rodar: npx tsx scripts/adv-fees-repro.ts
import { quoteFees } from "../lib/fees";
import { installmentSurchargeCents } from "../lib/asaas-fees";
import { splitFor } from "../lib/asaas-checkout";

const M = { marginBp: 100, marginFixedCents: 50 };
const sum = (q: ReturnType<typeof quoteFees>) => q.asaasCents + q.anticipationCents + q.platformCents + q.netCents;

console.log("== 1. Valores mínimos (Pix) ==");
for (const gross of [5, 100, 199, 200, 249]) {
  const q = quoteFees({ grossCents: gross, method: "pix", ...M });
  console.log(JSON.stringify({ gross, asaasCents: q.asaasCents, platformCents: q.platformCents, netCents: q.netCents, somaPartes: sum(q), lines: q.lines }));
}
console.log("split Pix R$ 0,05:", JSON.stringify(splitFor("w", { grossCents: 5, method: "pix", ...M })));

console.log("\n== 2. Líquido do lojista (pós-margem) à vista x parcelado com acréscimo, antecipando ==");
for (const base of [10_000, 100_000]) {
  const avista = quoteFees({ grossCents: base, method: "cartao", installments: 1, anticipate: true, ...M }).netCents;
  for (const n of [2, 6, 7, 12]) {
    const total = base + installmentSurchargeCents(base, n);
    const parc = quoteFees({ grossCents: total, method: "cartao", installments: n, anticipate: true, ...M }).netCents;
    console.log(JSON.stringify({ base, n, total, netAvista: avista, netParcelado: parc, diferenca: parc - avista }));
  }
}

console.log("\n== 3. O que o split manda ao lojista: à vista x parcelado com acréscimo ==");
for (const base of [10_000]) {
  const s1 = splitFor("w", { grossCents: base, method: "cartao", installments: 1, ...M })[0] as { fixedValue: number };
  const simAvista = quoteFees({ grossCents: base, method: "cartao", installments: 1, anticipate: true, ...M }).netCents;
  for (const n of [2, 12]) {
    const total = base + installmentSurchargeCents(base, n);
    const sN = splitFor("w", { grossCents: total, method: "cartao", installments: n, ...M })[0] as { totalFixedValue: number };
    const simN = quoteFees({ grossCents: total, method: "cartao", installments: n, anticipate: true, ...M });
    console.log(JSON.stringify({ base, n, total, splitAvista: s1.fixedValue, splitParcelado: sN.totalFixedValue, simuladorParceladoAntecipado: simN.netCents / 100, antecipacaoQueOCompradorPagou: simN.anticipationCents / 100, simuladorAvistaAntecipado: simAvista / 100 }));
  }
}

console.log("\n== 4. installmentSurchargeCents com parcelas extremas ==");
for (const n of [21, 50, 116, 117, 200]) console.log(JSON.stringify({ base: 10_000, n, surcharge: installmentSurchargeCents(10_000, n) }));

console.log("\n== 5. Arredondamento do split (cents -> reais) ==");
let bad = 0;
for (let g = 0; g <= 2_000_000; g += 7) {
  const v = (splitFor("w", { grossCents: g, method: "cartao", installments: 1, ...M })[0] as { fixedValue: number }).fixedValue;
  if (Math.round(v * 100) !== quoteFees({ grossCents: g, method: "cartao", installments: 1, ...M }).netCents) bad++;
}
console.log("divergências split x net:", bad);
