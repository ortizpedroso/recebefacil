import { cents, formatBRL, type Cents } from "./money";

// Valores de referência herdados do eventosbr (tabela pública do Asaas de jul/2026). Em nov/2026 o site mostrava
// Pix e boleto a R$ 2,15 com promoção de R$ 1,08; cartão e antecipação não foram conferidos de novo.
// Mudou lá, mude aqui: a tela Saque e taxas e o simulador leem só esta tabela.
export const ASAAS_FEES = {
  pixCents: 199,
  boletoCents: 199,
  card: [
    { upTo: 1, label: "Cartão à vista", fixedCents: 49, bp: 299 },
    { upTo: 6, label: "Cartão de 2 a 6 parcelas", fixedCents: 49, bp: 349 },
    { upTo: 12, label: "Cartão de 7 a 12 parcelas", fixedCents: 49, bp: 399 },
    { upTo: 21, label: "Cartão de 13 a 21 parcelas", fixedCents: 49, bp: 429 },
  ],
  anticipation: { cashMonthlyBp: 125, installmentMonthlyBp: 170 },
  withdrawal: { pixFreePerMonth: 30, pixCents: 200 },
  cardSettlementDays: 32,
  boletoSettlementDays: 1,
} as const;

export type PayMethod = "pix" | "boleto" | "cartao";

export type FeeQuote = {
  grossCents: number;
  asaasCents: number;
  anticipationCents: number;
  platformCents: number;
  netCents: number;
  lines: { label: string; cents: number }[];
};

// Margem da plataforma: soma R$ 0,50 onde o Asaas cobra valor fixo (Pix, boleto e a parte fixa do cartão) e 1 ponto
// percentual onde ele cobra porcentagem (só o cartão). O dono configura os dois valores em Plataforma.
export const DEFAULT_MARGIN_BP = 100;
export const DEFAULT_MARGIN_FIXED_CENTS = 50;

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
  return fixed + (method === "cartao" ? percentOf(grossCents, bp) : 0);
}

export function cardTier(installments: number) {
  return ASAAS_FEES.card.find((tier) => installments <= tier.upTo) ?? ASAAS_FEES.card[ASAAS_FEES.card.length - 1];
}

// Antecipar a parcela n custa a taxa mensal por n meses; a média de 1..N dá (N+1)/2 meses.
export function anticipationCents(baseCents: number, installments: number): number {
  if (installments <= 1) return percentOf(baseCents, ASAAS_FEES.anticipation.cashMonthlyBp);
  return Math.round((baseCents * ASAAS_FEES.anticipation.installmentMonthlyBp * (installments + 1)) / 2 / 10_000);
}

// Quanto do pagamento chega na subconta: o valor pago menos a taxa do Asaas e a margem da plataforma.
// platformFeeBp é legado (a taxa percentual antiga) e é ignorado; quem manda é marginBp/marginFixedCents.
export function quoteFees(input: { grossCents: Cents | number; method: PayMethod; installments?: number; anticipate?: boolean; platformFeeBp?: number; marginBp?: number; marginFixedCents?: number }): FeeQuote {
  const gross = Math.max(0, Math.round(input.grossCents));
  const installments = input.method === "cartao" ? Math.min(21, Math.max(1, Math.round(input.installments ?? 1))) : 1;
  const lines: FeeQuote["lines"] = [];
  let asaas = 0;
  if (input.method === "pix") {
    asaas = ASAAS_FEES.pixCents;
    lines.push({ label: "Taxa do Asaas (Pix)", cents: asaas });
  } else if (input.method === "boleto") {
    asaas = ASAAS_FEES.boletoCents;
    lines.push({ label: "Taxa do Asaas (boleto)", cents: asaas });
  } else {
    const tier = cardTier(installments);
    asaas = tier.fixedCents + percentOf(gross, tier.bp);
    lines.push({ label: `Taxa do Asaas (${tier.label.toLowerCase()})`, cents: asaas });
  }
  asaas = Math.min(asaas, gross);
  lines[0] = { ...lines[0], cents: asaas };
  const anticipation = input.method === "cartao" && input.anticipate ? anticipationCents(gross - asaas, installments) : 0;
  if (anticipation > 0) lines.push({ label: "Antecipação do cartão (Asaas)", cents: anticipation });
  const platform = Math.max(0, Math.min(marginCents(gross, input.method, input), gross - asaas));
  lines.push({ label: "Margem da plataforma", cents: platform });
  const net = Math.max(0, gross - asaas - anticipation - platform);
  return { grossCents: gross, asaasCents: asaas, anticipationCents: anticipation, platformCents: platform, netCents: net, lines };
}

// O Asaas dá saques Pix grátis por mês; depois disso cada um custa a tarifa fixa.
export function withdrawalFeeCents(withdrawalsThisMonth: number): number {
  return withdrawalsThisMonth < ASAAS_FEES.withdrawal.pixFreePerMonth ? 0 : ASAAS_FEES.withdrawal.pixCents;
}
