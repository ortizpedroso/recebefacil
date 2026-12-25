// Base pura da mediação de reembolso (regras já publicadas em lib/transparency.ts):
// arrependimento legal dentro de 7 dias corridos: o lojista tem 24 horas para agir;
// sem resposta (ou recusando o que a lei manda), a plataforma reembolsa integral e
// debita/compensa o lojista, devolvendo o próprio markup. Garantia/defeito/política
// do lojista: prazo curto de até 72 horas úteis; vencido sem ação, vira mediação
// com prova, sem reembolso automático. Fora dos 7 dias, arrependimento não é
// automático. Esta regra só decide; executar estorno/debito é outra fatia.

export type RefundReason = "arrependimento" | "garantia" | "defeito" | "politica-lojista";
export type MerchantAction = "aprovou" | "recusou" | null;

export type RefundMediationInput = {
  reason: RefundReason;
  // Quando o comprador pediu o reembolso.
  requestedAt: Date;
  // Início da contagem dos 7 dias: recebimento do produto/serviço (ou a compra, se não houver entrega).
  receivedAt: Date;
  merchantAction: MerchantAction;
  now: Date;
};

export type RefundMediationDecision = {
  state: "aguardando-lojista" | "reembolsar-agora" | "mediacao-com-prova";
  // Prazo do lojista agir; null quando não há relógio correndo.
  merchantDeadlineAt: Date | null;
  legalRegret: boolean;
  // Quem arca com o quê quando reembolsar: comprador integral, débito do lojista,
  // markup da plataforma devolvido só no arrependimento legal.
  refundBuyerInFull: boolean;
  debitMerchant: boolean;
  returnPlatformMarkup: boolean;
  reason: string;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// 72 horas úteis = 3 dias úteis no mesmo horário, pulando sábado e domingo.
export function addBusinessDays(from: Date, days: number): Date {
  const result = new Date(from.getTime());
  let remaining = days;
  while (remaining > 0) {
    result.setTime(result.getTime() + DAY_MS);
    const weekday = result.getUTCDay();
    if (weekday !== 0 && weekday !== 6) remaining -= 1;
  }
  return result;
}

export function decideRefundMediation(input: RefundMediationInput): RefundMediationDecision {
  const legalRegret =
    input.reason === "arrependimento" && input.requestedAt.getTime() - input.receivedAt.getTime() <= 7 * DAY_MS && input.requestedAt >= input.receivedAt;

  if (input.merchantAction === "aprovou") {
    return {
      state: "reembolsar-agora",
      merchantDeadlineAt: null,
      legalRegret,
      refundBuyerInFull: true,
      debitMerchant: true,
      returnPlatformMarkup: legalRegret,
      reason: "O lojista aprovou o reembolso.",
    };
  }

  if (legalRegret) {
    const deadline = new Date(input.requestedAt.getTime() + 24 * HOUR_MS);
    if (input.merchantAction === "recusou" || input.now >= deadline) {
      return {
        state: "reembolsar-agora",
        merchantDeadlineAt: deadline,
        legalRegret,
        refundBuyerInFull: true,
        debitMerchant: true,
        returnPlatformMarkup: true,
        reason:
          input.merchantAction === "recusou"
            ? "Arrependimento legal dentro de 7 dias não depende da aprovação do lojista: a plataforma reembolsa e debita o lojista."
            : "Passaram as 24 horas do lojista no arrependimento legal: a plataforma reembolsa integral e debita o lojista.",
      };
    }
    return {
      state: "aguardando-lojista",
      merchantDeadlineAt: deadline,
      legalRegret,
      refundBuyerInFull: false,
      debitMerchant: false,
      returnPlatformMarkup: false,
      reason: "Arrependimento legal dentro de 7 dias: o lojista tem 24 horas para agir.",
    };
  }

  if (input.reason === "arrependimento") {
    return {
      state: "mediacao-com-prova",
      merchantDeadlineAt: null,
      legalRegret: false,
      refundBuyerInFull: false,
      debitMerchant: false,
      returnPlatformMarkup: false,
      reason: "Fora dos 7 dias corridos o arrependimento não é automático: mediação com prova (defeito, garantia, oferta ou política do lojista).",
    };
  }

  const deadline = addBusinessDays(input.requestedAt, 3);
  if (input.merchantAction === "recusou" || input.now >= deadline) {
    return {
      state: "mediacao-com-prova",
      merchantDeadlineAt: deadline,
      legalRegret: false,
      refundBuyerInFull: false,
      debitMerchant: false,
      returnPlatformMarkup: false,
      reason:
        input.merchantAction === "recusou"
          ? "O lojista recusou: a plataforma medeia com a prova dos dois lados, sem reembolso automático."
          : "Venceu o prazo de 72 horas úteis sem ação do lojista: mediação com prova, sem reembolso automático.",
    };
  }
  return {
    state: "aguardando-lojista",
    merchantDeadlineAt: deadline,
    legalRegret: false,
    refundBuyerInFull: false,
    debitMerchant: false,
    returnPlatformMarkup: false,
    reason: "Garantia, defeito ou política do lojista: prazo de até 72 horas úteis para o lojista agir.",
  };
}

export type RefundMoneySplit = {
  refundCents: number;
  // Markup devolvido pela plataforma: só no arrependimento legal, proporcional ao reembolso.
  markupReturnedCents: number;
  // Custo do processador proporcional: fica com o lojista, o processador não devolve.
  processorCostCents: number;
  // Débito do lojista = reembolso - markup devolvido. No total legal: líquido + custo
  // do processador. Fora do arrependimento legal o markup fica e o débito é o reembolso inteiro.
  merchantDebitCents: number;
};

// Conta do reembolso (total ou parcial) a partir do snapshot da venda.
// Proporcional com teto no que ainda não foi devolvido: dois parciais nunca
// devolvem markup acima do markup da venda.
export function refundMoneySplit(input: {
  grossCents: number;
  processorFeeCents: number;
  platformFeeCents: number;
  refundCents: number;
  returnMarkup: boolean;
  alreadyRefundedCents?: number;
  alreadyMarkupReturnedCents?: number;
}): RefundMoneySplit {
  const gross = Math.max(0, input.grossCents);
  const refundCents = Math.max(0, Math.min(input.refundCents, gross - Math.max(0, input.alreadyRefundedCents ?? 0)));
  const share = (fee: number) => (gross > 0 ? Math.round((fee * refundCents) / gross) : 0);
  const markupCap = Math.max(0, input.platformFeeCents - Math.max(0, input.alreadyMarkupReturnedCents ?? 0));
  const markupReturnedCents = input.returnMarkup ? Math.min(share(input.platformFeeCents), markupCap, refundCents) : 0;
  return {
    refundCents,
    markupReturnedCents,
    processorCostCents: Math.min(share(input.processorFeeCents), refundCents),
    merchantDebitCents: refundCents - markupReturnedCents,
  };
}
