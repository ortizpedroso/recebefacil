import { createHash } from "node:crypto";
import { formatDateBR, shiftDays } from "./dates";
import { DomainError } from "./errors";
import { onlyDigits } from "./masks";
import { formatBRL, cents } from "./money";

export const QUOTE_STATUSES = ["rascunho", "enviado", "aprovado", "recusado", "cancelado"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
// "vencido" não é gravado: é um orçamento enviado cuja validade passou.
export type QuoteDisplayStatus = QuoteStatus | "vencido" | "ajuste";

const NEXT: Record<QuoteStatus, readonly QuoteStatus[]> = {
  rascunho: ["enviado", "cancelado"],
  enviado: ["aprovado", "recusado", "cancelado"],
  aprovado: [],
  recusado: [],
  cancelado: [],
};

export function canMove(from: QuoteStatus, to: QuoteStatus): boolean {
  return NEXT[from].includes(to);
}

export function displayStatus(status: QuoteStatus, validUntil: string, today: string, adjusting = false): QuoteDisplayStatus {
  if (status === "enviado" && adjusting) return "ajuste";
  return status === "enviado" && validUntil < today ? "vencido" : status;
}

export const MAX_ADJUSTMENT_CHARS = 1000;

export type FollowupStage = "lembrete" | "duvida" | "ultimo";
export type FollowupChannel = "email" | "whatsapp";

export const DECLINE_REASONS = ["preco", "prazo", "outro_fornecedor", "nao_e_o_momento", "outro"] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number] | "";
export const DECLINE_LABEL: Record<Exclude<DeclineReason, "">, string> = {
  preco: "Achei caro",
  prazo: "O prazo não serve",
  outro_fornecedor: "Fechei com outro profissional",
  nao_e_o_momento: "Não é o momento",
  outro: "Outro motivo",
};
export const MAX_DECLINE_NOTE = 500;

// Entrada pública: motivo fora da lista vira "não informado" e a nota é aparada e limitada.
export function parseDecline(raw: { reason?: unknown; note?: unknown }): { reason: DeclineReason; note: string } {
  const reason = (DECLINE_REASONS as readonly unknown[]).includes(raw?.reason) ? (raw.reason as DeclineReason) : "";
  const note = typeof raw?.note === "string" ? raw.note.trim().slice(0, MAX_DECLINE_NOTE).trim() : "";
  return { reason, note };
}

export const LINE_KINDS = ["mao_de_obra", "material", "outro"] as const;
export type LineKind = (typeof LINE_KINDS)[number];
export const LINE_LABEL: Record<LineKind, string> = { mao_de_obra: "Mão de obra", material: "Material", outro: "Outros" };

export const PAYMENT_KINDS = ["antecipado", "metade", "entrega"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export const PAYMENT_LABEL: Record<PaymentKind, string> = {
  antecipado: "Tudo ao aprovar",
  metade: "50% ao aprovar e 50% na entrega",
  entrega: "Tudo na entrega do serviço",
};

// O CDC (art. 40) dá 10 dias de validade ao orçamento quando nada diz o contrário.
export const DEFAULT_VALIDITY_DAYS = 10;
export const defaultValidUntil = (quotedOn: string) => shiftDays(quotedOn, DEFAULT_VALIDITY_DAYS);

export type LineInput = { catalogItemId: string | null; description: string; includes: string; kind: LineKind; quantity: number; unitCents: number; removable: boolean; saveToCatalog?: boolean };
export type QuoteInput = {
  clientId: string;
  contactLabel: string;
  contactPhone: string;
  quotedOn: string;
  validUntil: string;
  serviceStart: string;
  serviceEnd: string;
  paymentKind: PaymentKind;
  notIncluded: string;
  notes: string;
  lines: LineInput[];
};

export type QuoteLine = { id: string; description: string; includes: string; kind: LineKind; quantity: number; unitCents: number; removable: boolean };

const MAX_LINES = 40;
const MAX_TOTAL_CENTS = 2_000_000_000;

export const isPhone = (value: string) => {
  const digits = onlyDigits(value).length;
  return digits >= 10 && digits <= 13;
};

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export const lineTotal = (line: { quantity: number; unitCents: number }) => line.quantity * line.unitCents;

export function totalOf(lines: readonly { quantity: number; unitCents: number }[]): number {
  return lines.reduce((sum, line) => sum + lineTotal(line), 0);
}

// Subtotais separados de mão de obra e material, como o CDC pede no orçamento.
// O tipo do item só ajuda o cliente quando o orçamento mistura tipos. Com um só tipo ele repete o total e engana.
export const mixesKinds = (lines: readonly { kind: LineKind }[]) => new Set(lines.map((line) => line.kind)).size > 1;

export function subtotals(lines: readonly (QuoteLine | LineInput)[]): Record<LineKind, number> {
  const result: Record<LineKind, number> = { mao_de_obra: 0, material: 0, outro: 0 };
  for (const line of lines) result[line.kind] += lineTotal(line);
  return result;
}

export function validateQuote(input: QuoteInput): QuoteInput {
  const contactLabel = input.contactLabel.trim();
  if (contactLabel.length > 80) throw new DomainError("O nome do contato aceita até 80 caracteres.");
  const contactPhone = input.contactPhone.trim();
  if (contactPhone && !isPhone(contactPhone)) throw new DomainError("WhatsApp inválido. Informe o DDD e o número.");
  if (!isDate(input.quotedOn)) throw new DomainError("Informe a data do orçamento.");
  if (!isDate(input.validUntil) || input.validUntil < input.quotedOn) throw new DomainError("A validade não pode ser antes da data do orçamento.");
  for (const date of [input.serviceStart, input.serviceEnd]) {
    if (date && !isDate(date)) throw new DomainError("Data de execução inválida.");
  }
  if (input.serviceStart && input.serviceEnd && input.serviceEnd < input.serviceStart) throw new DomainError("O fim da execução não pode ser antes do início.");
  if (!PAYMENT_KINDS.includes(input.paymentKind)) throw new DomainError("Escolha como o cliente paga.");
  if (input.paymentKind !== "antecipado" && !input.serviceStart && !input.serviceEnd) throw new DomainError("Informe a data de execução: o saldo vence na entrega.");
  if (input.lines.length === 0) throw new DomainError("Coloque ao menos um item no orçamento.");
  if (input.lines.length > MAX_LINES) throw new DomainError(`O orçamento aceita até ${MAX_LINES} itens.`);
  const lines = input.lines.map((line) => {
    const description = line.description.trim();
    if (!description || description.length > 160) throw new DomainError("Cada item precisa de uma descrição de até 160 caracteres.");
    if (!LINE_KINDS.includes(line.kind)) throw new DomainError("Tipo de item inválido.");
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 9999) throw new DomainError("A quantidade vai de 1 a 9999.");
    if (!Number.isInteger(line.unitCents) || line.unitCents < 1) throw new DomainError("Todo item precisa de um valor maior que zero.");
    if (line.includes.length > 1000) throw new DomainError("O que está incluso aceita até 1000 caracteres.");
    return { ...line, description, includes: line.includes.trim() };
  });
  if (totalOf(lines) > MAX_TOTAL_CENTS) throw new DomainError("O total do orçamento passa do limite.");
  return { ...input, contactLabel: input.clientId ? "" : contactLabel, contactPhone: input.clientId ? "" : contactPhone, lines, notIncluded: input.notIncluded.trim(), notes: input.notes.trim() };
}

// Itens que o cliente leva: os obrigatórios mais os opcionais que ele deixou marcados.
export function chosenLines<T extends { id: string; removable: boolean }>(lines: readonly T[], chosenIds: readonly string[]): T[] {
  const chosen = new Set(chosenIds);
  const kept = lines.filter((line) => !line.removable || chosen.has(line.id));
  if (kept.length === 0) throw new DomainError("Marque ao menos um item para aprovar.");
  return kept;
}

export type PaymentPlan = {
  mode: "avista" | "parcelado";
  entryCents: number;
  firstDue: string;
  dueNowCents: number;
  dueLaterCents: number;
  dueLaterOn: string | null;
};

// Cada condição vira um plano de venda que o sistema já sabe cobrar: à vista, ou parcelado em 1 vez com entrada de 0 ou 50%.
// A entrada é a metade para baixo e o saldo leva o resto dos centavos, então a soma sempre fecha.
export function paymentPlan(kind: PaymentKind, totalCents: number, today: string, serviceStart: string, serviceEnd: string): PaymentPlan {
  if (kind === "antecipado") return { mode: "avista", entryCents: 0, firstDue: today, dueNowCents: totalCents, dueLaterCents: 0, dueLaterOn: null };
  const delivery = serviceEnd || serviceStart;
  if (!delivery) throw new DomainError("Informe a data de execução: o saldo vence na entrega.");
  const dueLaterOn = delivery < today ? today : delivery;
  const entryCents = kind === "metade" ? Math.floor(totalCents / 2) : 0;
  return { mode: "parcelado", entryCents, firstDue: dueLaterOn, dueNowCents: entryCents, dueLaterCents: totalCents - entryCents, dueLaterOn };
}

export function paymentSentence(plan: Pick<PaymentPlan, "dueNowCents" | "dueLaterCents" | "dueLaterOn">): string {
  const now = formatBRL(cents(plan.dueNowCents));
  const later = formatBRL(cents(plan.dueLaterCents));
  const on = plan.dueLaterOn ? formatDateBR(plan.dueLaterOn) : "";
  if (plan.dueLaterCents === 0) return `Pagamento combinado: ${now} ao aprovar.`;
  if (plan.dueNowCents === 0) return `Pagamento combinado: ${later} na entrega do serviço, até ${on}.`;
  return `Pagamento combinado: ${now} ao aprovar e ${later} na entrega do serviço, até ${on}.`;
}

export type AcceptanceSnapshot = {
  code: string;
  quotedOn: string;
  validUntil: string;
  serviceStart: string;
  serviceEnd: string;
  payment: string;
  notIncluded: string;
  lines: { description: string; includes: string; kind: LineKind; quantity: number; unitCents: number }[];
  totalCents: number;
};

// A impressão digital do que o cliente viu e aprovou. Muda uma vírgula do orçamento e o hash muda.
export function acceptanceHash(snapshot: AcceptanceSnapshot): string {
  const canonical = {
    code: snapshot.code,
    quotedOn: snapshot.quotedOn,
    validUntil: snapshot.validUntil,
    serviceStart: snapshot.serviceStart,
    serviceEnd: snapshot.serviceEnd,
    payment: snapshot.payment,
    notIncluded: snapshot.notIncluded,
    lines: snapshot.lines.map((line) => ({ description: line.description, includes: line.includes, kind: line.kind, quantity: line.quantity, unitCents: line.unitCents })),
    totalCents: snapshot.totalCents,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

// O nome que assina o aceite: de 3 a 80 caracteres, só letras, espaço e a pontuação comum de nomes.
export function acceptedName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 80 || !/^[\p{L}][\p{L}\p{M}'.\- ]+$/u.test(name)) throw new DomainError("Digite seu nome completo para aprovar.");
  return name;
}
