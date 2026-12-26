import { cents, formatBRL, type Cents } from "./money";

// Tabela de preço única e versionada (fundação de confiança, spec v2): simulador, checkout, extrato e tela de
// taxas leem só daqui. Taxas do processador conferidas na conta PJ em 20/12/2026. Mudou o custo ou a margem,
// crie uma versão nova com data de vigência; nunca edite uma versão já usada numa venda.
export const PRICE_TABLE = {
  version: "2026-12-25",
  effectiveFrom: "2026-12-25",
  processor: {
    pixCents: 199,
    boletoCents: 199,
    card: [
      { upTo: 1, label: "Cartão à vista", fixedCents: 49, bp: 299 },
      { upTo: 6, label: "Cartão de 2 a 6 parcelas", fixedCents: 49, bp: 349 },
      { upTo: 12, label: "Cartão de 7 a 12 parcelas", fixedCents: 49, bp: 399 },
      { upTo: 21, label: "Cartão de 13 a 21 parcelas", fixedCents: 49, bp: 429 },
    ],
    debit: { fixedCents: 35, bp: 189, settlementDays: 1 },
    anticipation: { cashMonthlyBp: 125, installmentMonthlyBp: 170 },
    cardSettlementDays: 32,
    boletoSettlementDays: 1,
  },
  platform: {
    marginBp: 150,
    marginFixedCents: 100,
    debitMarginFixedCents: 99,
    anticipationMarginMonthlyBp: 50,
    showcaseMarginBp: 200,
    showcaseFundExtraBp: 50,
    withdrawalPixCents: 0,
    withdrawalPixMinCents: 100,
    minSaleCents: 1990,
    minInstallmentCents: 1000,
    monthlyMinimumCents: 2990,
    monthlyMinimumFreeDays: 30,
  },
} as const;

// Compatibilidade: código existente lê as taxas do processador por este nome.
export const ASAAS_FEES = PRICE_TABLE.processor;

export type PayMethod = "pix" | "boleto" | "cartao" | "debito";

export const MIN_SALE_CENTS = PRICE_TABLE.platform.minSaleCents;
export const MIN_INSTALLMENT_CENTS = PRICE_TABLE.platform.minInstallmentCents;
export const MONTHLY_MINIMUM_CENTS = PRICE_TABLE.platform.monthlyMinimumCents;
export const MONTHLY_MINIMUM_FREE_DAYS = PRICE_TABLE.platform.monthlyMinimumFreeDays;

export function saleMinimumError(totalCents: number): string | null {
  return totalCents >= MIN_SALE_CENTS ? null : "A venda mínima é de R$ 19,90.";
}

export function maxInstallmentsForMinimum(totalCents: number, configuredMax: number): number {
  return Math.max(1, Math.min(configuredMax, Math.floor(totalCents / MIN_INSTALLMENT_CENTS) || 1));
}

export type FeeQuote = {
  priceTableVersion: string;
  priceTableEffectiveFrom: string;
  settlementDays: number;
  grossCents: number;
  asaasCents: number;
  anticipationCents: number;
  anticipationFinancialCents: number;
  anticipationPlatformCents: number;
  platformCents: number;
  netCents: number;
  lines: { label: string; cents: number }[];
};

// Margem da plataforma (decisão de 22/12/2026): +R$ 1,00 onde o processador cobra valor fixo e +1,5 ponto
// percentual onde ele cobra porcentagem. No débito a parte fixa é R$ 0,99, para fechar 3,39% + R$ 1,34.
export const DEFAULT_MARGIN_BP = PRICE_TABLE.platform.marginBp;
export const DEFAULT_MARGIN_FIXED_CENTS = PRICE_TABLE.platform.marginFixedCents;
export const DEFAULT_ANTICIPATION_MARGIN_MONTHLY_BP = PRICE_TABLE.platform.anticipationMarginMonthlyBp;

export type PlatformMargin = { marginBp: number; marginFixedCents: number };

// Texto da margem para as telas de venda, sempre a partir do valor configurado em Plataforma. Ex.: "1% no cartão + R$ 0,50 por cobrança".
export function marginLabel({ marginBp, marginFixedCents }: PlatformMargin): string {
  const percent = (marginBp / 100).toFixed(2).replace(/\.?0+$/, "").replace(".", ",");
  const parts = [marginBp > 0 ? `${percent}% no cartão` : "", marginFixedCents > 0 ? `${formatBRL(cents(marginFixedCents))} por cobrança` : ""].filter(Boolean);
  return parts.length ? parts.join(" + ") : "sem margem";
}

const percentOf = (cents: number, bp: number) => Math.round((cents * bp) / 10_000);

export function marginCents(grossCents: number, method: PayMethod, margin: Partial<PlatformMargin> = {}): number {
  const fixed = margin.marginFixedCents ?? DEFAULT_MARGIN_FIXED_CENTS;
  const bp = margin.marginBp ?? DEFAULT_MARGIN_BP;
  const fixedCents = method === "debito" && margin.marginFixedCents === undefined ? PRICE_TABLE.platform.debitMarginFixedCents : fixed;
  return fixedCents + (method === "cartao" || method === "debito" ? percentOf(grossCents, bp) : 0);
}

export function cardTier(installments: number) {
  return ASAAS_FEES.card.find((tier) => installments <= tier.upTo) ?? ASAAS_FEES.card[ASAAS_FEES.card.length - 1];
}

// Antecipar a parcela n custa a taxa mensal por n meses; a média de 1..N dá (N+1)/2 meses.
// A quebra é aberta: taxa financeira do processador + taxa da plataforma (+0,50 ponto ao mês), que financia o fundo.
export function anticipationBreakdown(baseCents: number, installments: number, platformMonthlyBp: number = DEFAULT_ANTICIPATION_MARGIN_MONTHLY_BP) {
  const monthsTimes2 = installments <= 1 ? 2 : installments + 1;
  const financialBp = installments <= 1 ? ASAAS_FEES.anticipation.cashMonthlyBp : ASAAS_FEES.anticipation.installmentMonthlyBp;
  const financialCents = Math.round((baseCents * financialBp * monthsTimes2) / 2 / 10_000);
  const platformCents = Math.round((baseCents * platformMonthlyBp * monthsTimes2) / 2 / 10_000);
  return { financialCents, platformCents, totalCents: financialCents + platformCents };
}

// Só a parte financeira, para quem já separa a margem da plataforma por fora.
export function anticipationCents(baseCents: number, installments: number): number {
  return anticipationBreakdown(baseCents, installments, 0).financialCents;
}

// Quanto do pagamento chega na subconta: o valor pago menos a taxa do Asaas e a margem da plataforma.
// platformFeeBp é legado (a taxa percentual antiga) e é ignorado; quem manda é marginBp/marginFixedCents.
export function quoteFees(input: { grossCents: Cents | number; method: PayMethod; installments?: number; anticipate?: boolean; platformFeeBp?: number; marginBp?: number; marginFixedCents?: number; anticipationMarginMonthlyBp?: number }): FeeQuote {
  const gross = Math.max(0, Math.round(input.grossCents));
  const installments = input.method === "cartao" ? Math.min(21, Math.max(1, Math.round(input.installments ?? 1))) : 1;
  const lines: FeeQuote["lines"] = [];
  let asaas = 0;
  if (input.method === "pix") {
    asaas = ASAAS_FEES.pixCents;
    lines.push({ label: "Taxa de processamento (Pix)", cents: asaas });
  } else if (input.method === "boleto") {
    asaas = ASAAS_FEES.boletoCents;
    lines.push({ label: "Taxa de processamento (boleto)", cents: asaas });
  } else if (input.method === "debito") {
    asaas = ASAAS_FEES.debit.fixedCents + percentOf(gross, ASAAS_FEES.debit.bp);
    lines.push({ label: "Taxa de processamento (débito)", cents: asaas });
  } else {
    const tier = cardTier(installments);
    asaas = tier.fixedCents + percentOf(gross, tier.bp);
    lines.push({ label: `Taxa de processamento (${tier.label.toLowerCase()})`, cents: asaas });
  }
  asaas = Math.min(asaas, gross);
  lines[0] = { ...lines[0], cents: asaas };
  const platform = Math.max(0, Math.min(marginCents(gross, input.method, input), gross - asaas));
  lines.push({ label: "Taxa da plataforma", cents: platform });
  // A antecipação incide sobre o líquido que o lojista receberia no prazo, e aparece discriminada.
  const anticipationBase = Math.max(0, gross - asaas - platform);
  const breakdown = input.method === "cartao" && input.anticipate
    ? anticipationBreakdown(anticipationBase, installments, input.anticipationMarginMonthlyBp ?? DEFAULT_ANTICIPATION_MARGIN_MONTHLY_BP)
    : { financialCents: 0, platformCents: 0, totalCents: 0 };
  const anticipation = Math.min(breakdown.totalCents, anticipationBase);
  const anticipationFinancial = Math.min(breakdown.financialCents, anticipation);
  const anticipationPlatform = anticipation - anticipationFinancial;
  if (anticipationFinancial > 0) lines.push({ label: "Antecipação: taxa financeira", cents: anticipationFinancial });
  if (anticipationPlatform > 0) lines.push({ label: "Antecipação: taxa da plataforma", cents: anticipationPlatform });
  const net = Math.max(0, gross - asaas - anticipation - platform);
  const settlementDays = input.method === "pix" ? 0 : input.method === "boleto" ? ASAAS_FEES.boletoSettlementDays : input.method === "debito" ? ASAAS_FEES.debit.settlementDays : ASAAS_FEES.cardSettlementDays;
  return {
    priceTableVersion: PRICE_TABLE.version,
    priceTableEffectiveFrom: PRICE_TABLE.effectiveFrom,
    settlementDays,
    grossCents: gross,
    asaasCents: asaas,
    anticipationCents: anticipation,
    anticipationFinancialCents: anticipationFinancial,
    anticipationPlatformCents: anticipationPlatform,
    platformCents: platform,
    netCents: net,
    lines,
  };
}

// Saque por Pix é grátis, sem limite mensal da plataforma, a partir de R$ 1,00 (spec v2).
// O parâmetro fica só para compatibilidade com quem já conta os saques do mês.
export function withdrawalFeeCents(_withdrawalsThisMonth = 0): number {
  return PRICE_TABLE.platform.withdrawalPixCents;
}

// Infoproduto de vitrine/afiliado: markup de 2,0 pontos no cartão; 0,5 ponto
// extra financia o fundo. Lojista/serviço fora da vitrine segue a margem base.
export const SHOWCASE_MARGIN_BP = PRICE_TABLE.platform.showcaseMarginBp;
export function marginForSale(base: PlatformMargin, showcaseAffiliate: boolean): PlatformMargin {
  return showcaseAffiliate ? { ...base, marginBp: Math.max(base.marginBp, SHOWCASE_MARGIN_BP) } : base;
}
export function showcaseFundExtraCents(grossCents: number, method: PayMethod): number {
  return method === "cartao" ? percentOf(grossCents, PRICE_TABLE.platform.showcaseFundExtraBp) : 0;
}
