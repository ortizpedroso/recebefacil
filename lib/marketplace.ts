// Vitrine/afiliados/anti-pirataria (25/12/2026). Regras puras, sem banco:
// o mesmo cálculo vale no split, no extrato e nos testes.

export const SHOWCASE_TERMS_VERSION = "2026-12-25";
export const MAX_COMMISSION_BP = 9000; // 90% do líquido; lojista nunca fica negativo.
export const MIN_COMMISSION_BP = 100; // 1%

export type ShowcaseInput = {
  enabled: boolean;
  active: boolean;
  kind: string;
  name: string;
  description: string;
  category: string;
  priceCents: number;
  commissionBp: number;
  ownershipDeclared: boolean;
  termsAccepted: boolean;
  merchantStatus: string; // ativo | suspenso | banido
  showcaseStatus: string; // "" | ativo | removido_cautelar | suspenso
  merchantDocument: string;
  merchantEmail: string;
};

// Checklist transparente de entrada: sem score secreto. Produto fora da
// vitrine por padrão; serviço local/item usado simplesmente não liga a chave.
export function showcaseMissing(input: ShowcaseInput): string[] {
  const missing: string[] = [];
  if (!input.enabled) missing.push("ligar a vitrine neste produto");
  if (!input.active) missing.push("produto ativo");
  if (input.kind === "mensalidade") missing.push("produto de venda única (mensalidade fica fora da vitrine)");
  if (!input.name.trim()) missing.push("nome do produto");
  if (input.description.trim().length < 20) missing.push("descrição com pelo menos 20 caracteres");
  if (!input.category.trim()) missing.push("categoria");
  if (input.priceCents < 1990) missing.push("preço mínimo de R$ 19,90");
  if (!Number.isInteger(input.commissionBp) || input.commissionBp < MIN_COMMISSION_BP || input.commissionBp > MAX_COMMISSION_BP)
    missing.push("comissão do afiliado entre 1% e 90% do líquido");
  if (!input.ownershipDeclared) missing.push("declaração de titularidade ou licença");
  if (!input.termsAccepted) missing.push("aceite dos termos de vitrine e anti-pirataria");
  if (!input.merchantDocument.replace(/\D/g, "")) missing.push("lojista identificado com CPF/CNPJ");
  if (!input.merchantEmail.trim()) missing.push("e-mail de suporte do lojista");
  if (input.merchantStatus !== "ativo") missing.push("conta do lojista sem suspensão/banimento");
  if (input.showcaseStatus === "removido_cautelar" || input.showcaseStatus === "suspenso")
    missing.push("produto sem remoção cautelar/suspensão de moderação");
  return missing;
}

export function showcaseEligible(input: ShowcaseInput): boolean {
  return showcaseMissing(input).length === 0;
}

// Comissão sobre o líquido depois de processador e plataforma: base clara
// para lojista e afiliado, igual no split e no extrato. Arredonda para baixo
// para a soma lojista+afiliado nunca passar do líquido.
export function commissionCents(netCents: number, commissionBp: number): number {
  if (netCents <= 0 || commissionBp <= 0) return 0;
  const bp = Math.min(MAX_COMMISSION_BP, Math.max(0, Math.floor(commissionBp)));
  return Math.floor((netCents * bp) / 10000);
}

export function splitNet(netCents: number, commissionBp: number): { merchantCents: number; affiliateCents: number } {
  const affiliateCents = commissionCents(netCents, commissionBp);
  return { merchantCents: Math.max(0, netCents - affiliateCents), affiliateCents };
}

// Comissão só libera depois da janela de arrependimento. Digital/serviço:
// 7 dias corridos. Físico: 14 dias (entrega + arrependimento) sem rastreio
// integrado nesta fatia; reembolso/chargeback antes disso debita a comissão.
export function commissionAvailableOn(paidOn: string, format: string): string {
  const days = format === "fisico" ? 14 : 7;
  const date = new Date(`${paidOn}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function commissionStatusOn(availableOn: string, today: string): "aguardando_janela" | "liberada" {
  return today >= availableOn ? "liberada" : "aguardando_janela";
}

// Autofraude: compra pelo próprio link não comissiona. Compara organização,
// e-mail e documento do comprador com os do afiliado quando houver dado.
export function isSelfPurchase(input: {
  affiliateOrganizationId: string;
  merchantOrganizationId: string;
  affiliateEmail: string;
  affiliateDocument: string;
  buyerEmail: string;
  buyerDocument: string;
}): boolean {
  if (input.affiliateOrganizationId === input.merchantOrganizationId) return true;
  const email = (v: string) => v.trim().toLowerCase();
  if (email(input.affiliateEmail) && email(input.affiliateEmail) === email(input.buyerEmail)) return true;
  const digits = (v: string) => v.replace(/\D/g, "");
  if (digits(input.affiliateDocument) && digits(input.affiliateDocument) === digits(input.buyerDocument)) return true;
  return false;
}

export type ReportStatus =
  | "recebida"
  | "remocao_cautelar"
  | "defesa"
  | "decidida_procedente"
  | "decidida_improcedente"
  | "recurso"
  | "encerrada";

export type Sanction = "nenhuma" | "remover_produto" | "suspender_conta" | "banir_conta";

// Escala rígida e auditável: pirataria confirmada remove e suspende;
// reincidência ou escala bane. Improcedente restaura, sem punir inocente.
export function sanctionFor(input: { confirmed: boolean; priorConfirmed: number; largeScale: boolean }): Sanction {
  if (!input.confirmed) return "nenhuma";
  if (input.largeScale || input.priorConfirmed >= 1) return "banir_conta";
  return "suspender_conta";
}

export function nextReportStatus(current: ReportStatus, action: string): ReportStatus | null {
  const flow: Record<string, Partial<Record<ReportStatus, ReportStatus>>> = {
    remover_cautelar: { recebida: "remocao_cautelar" },
    defender: { remocao_cautelar: "defesa", recebida: "defesa" },
    decidir_procedente: { remocao_cautelar: "decidida_procedente", defesa: "decidida_procedente", recebida: "decidida_procedente" },
    decidir_improcedente: { remocao_cautelar: "decidida_improcedente", defesa: "decidida_improcedente", recebida: "decidida_improcedente" },
    recorrer: { decidida_procedente: "recurso", decidida_improcedente: "recurso" },
    encerrar: { decidida_procedente: "encerrada", decidida_improcedente: "encerrada", recurso: "encerrada" },
  };
  return flow[action]?.[current] ?? null;
}

export function protocolFor(id: string, createdAt: string): string {
  const day = createdAt.slice(0, 10).replaceAll("-", "");
  return `DEN-${day}-${id.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
}

export function affiliateCodeFor(id: string): string {
  return id.replaceAll("-", "").slice(0, 12).toLowerCase();
}
