import { anticipationBreakdown, cardTier, DEFAULT_MARGIN_BP, DEFAULT_MARGIN_FIXED_CENTS, marginCents, type PlatformMargin } from "./fees";

// Percentual de processamento do cartão em pontos-base (299, 349, 399 ou 429). A tabela é a de lib/fees.ts.
export function cardFeeBp(installments: number): number {
  return cardTier(installments).bp;
}

const processing = (gross: number, installments: number) => cardTier(installments).fixedCents + Math.round((gross * cardFeeBp(installments)) / 10_000);

// Antecipação completa da tabela versionada: taxa financeira + taxa da plataforma, sobre o líquido no prazo.
function anticipation(gross: number, installments: number, margin: PlatformMargin): number {
  const base = gross - processing(gross, installments) - marginCents(gross, "cartao", margin);
  return anticipationBreakdown(Math.max(0, base), installments).totalCents;
}

// O que sobra para o lojista no cartão quando o comprador paga `gross` em N vezes com a antecipação, já descontada a margem da plataforma.
// A margem tem parte percentual: ela cresce com o total, e por isso entra na equalização do acréscimo.
function netReal(gross: number, installments: number, margin: PlatformMargin): number {
  return gross - processing(gross, installments) - anticipation(gross, installments, margin) - marginCents(gross, "cartao", margin);
}

// Acréscimo que o comprador paga ao parcelar o cartão: o menor total T >= base em que o líquido COMPLETO do lojista (taxa do Asaas,
// antecipação e margem da plataforma) iguala o líquido completo de uma venda à vista. Sem `margin`, vale a margem padrão da plataforma.
export function installmentSurchargeCents(baseCents: number, rawInstallments: number, margin: Partial<PlatformMargin> = {}): number {
  if (!(rawInstallments > 1) || !(baseCents > 0)) return 0;
  const installments = Math.min(21, Math.round(rawInstallments)); // a tabela do Asaas vai até 21 parcelas
  const full: PlatformMargin = { marginBp: margin.marginBp ?? DEFAULT_MARGIN_BP, marginFixedCents: margin.marginFixedCents ?? DEFAULT_MARGIN_FIXED_CENTS };
  const target = netReal(baseCents, 1, full);
  let low = baseCents;
  let high = baseCents * 2 + 100; // cobre com folga a maior taxa possível (4,29% + 1,70% x 11 meses + margem)
  while (netReal(high, installments, full) < target) high *= 2;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (netReal(mid, installments, full) >= target) high = mid;
    else low = mid + 1;
  }
  return low - baseCents;
}