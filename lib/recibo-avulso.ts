import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { DB } from "./db";
import { documentKind } from "./documents";
import { DomainError } from "./errors";
import { receiptNumber } from "./receipt";
import { organizations, receipts } from "./schema";
import { formatDateBR, todayIn } from "./dates";
import { cents, formatBRL } from "./money";
import { DEFAULT_RECEIPT_TEXT } from "./receipt-default-text";

// O número segue o padrão do recibo de pagamento (lib/receipt.ts): "R-" e 8 caracteres do id.
export { receiptNumber, DEFAULT_RECEIPT_TEXT };

export type ReceiptInput = {
  clientName: string;
  clientDocument?: string;
  amountCents: number;
  description: string;
  paidOn: string;
  // Texto livre do recibo (quitação, agradecimento). Vazio é válido.
  text?: string;
};

export const MAX_RECEIPT_TEXT = 1000;

// Teto do int4 (2^31 - 1): receipts.amount_cents é integer no banco, então valores maiores estouram a coluna no INSERT.
const MAX_AMOUNT_CENTS = 2_147_483_647;

function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Valida e normaliza os campos do recibo; usado ao criar e ao alterar, para as duas regras serem as mesmas.
function cleanReceipt(input: ReceiptInput) {
  const clientName = input.clientName.trim();
  const clientDocument = (input.clientDocument ?? "").trim();
  const description = input.description.trim();
  const paidOn = input.paidOn.trim();
  const text = (input.text ?? "").trim();
  if (!clientName) throw new DomainError("Informe o nome do cliente.");
  if (clientName.length > 120) throw new DomainError("O nome do cliente passa de 120 letras.");
  if (clientDocument.length > 30) throw new DomainError("Revise o CPF ou CNPJ.");
  if (clientDocument && documentKind(clientDocument) === null) throw new DomainError("CPF ou CNPJ inválido.");
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new DomainError("Informe um valor maior que zero.");
  if (input.amountCents > MAX_AMOUNT_CENTS) throw new DomainError("O valor é alto demais para um recibo.");
  if (!description) throw new DomainError("Informe a que se refere o recibo.");
  if (description.length > 500) throw new DomainError("O texto de “Referente a” passa de 500 letras.");
  if (text.length > MAX_RECEIPT_TEXT) throw new DomainError(`O texto do recibo passa de ${MAX_RECEIPT_TEXT} letras.`);
  if (!paidOn) throw new DomainError("Informe a data do pagamento.");
  if (!isIsoDate(paidOn)) throw new DomainError("A data do pagamento é inválida.");
  return { clientName, clientDocument, amountCents: input.amountCents, description, text, paidOn };
}

export async function createReceipt(db: DB, organizationId: string, input: ReceiptInput) {
  const values = cleanReceipt(input);
  const id = randomUUID();
  await db.insert(receipts).values({ id, organizationId, ...values, createdAt: new Date().toISOString() });
  return id;
}

// Copia um recibo avulso da empresa: mesmos cliente, documento, valor, referente e texto, com número novo
// e a data de hoje (no fuso da empresa) como data do pagamento. `now` existe só para os testes.
export async function duplicateReceipt(db: DB, organizationId: string, id: string, now: Date = new Date()) {
  const [source] = await db.select().from(receipts).where(and(eq(receipts.organizationId, organizationId), eq(receipts.id, id)));
  if (!source) throw new DomainError("Recibo não encontrado.");
  const [org] = await db.select({ timezone: organizations.timezone }).from(organizations).where(eq(organizations.id, organizationId));
  if (!org) throw new DomainError("Empresa não encontrada.");
  return createReceipt(db, organizationId, {
    clientName: source.clientName,
    clientDocument: source.clientDocument,
    amountCents: source.amountCents,
    description: source.description,
    text: source.text,
    paidOn: todayIn(org.timezone, now),
  });
}
// Altera um recibo avulso da empresa. O número e a data de emissão (createdAt) não mudam.
export async function updateReceipt(db: DB, organizationId: string, id: string, input: ReceiptInput) {
  const values = cleanReceipt(input);
  const updated = await db.update(receipts).set(values).where(and(eq(receipts.organizationId, organizationId), eq(receipts.id, id))).returning({ id: receipts.id });
  if (updated.length === 0) throw new DomainError("Recibo não encontrado.");
}

export async function deleteReceipt(db: DB, organizationId: string, id: string) {
  const deleted = await db.delete(receipts).where(and(eq(receipts.organizationId, organizationId), eq(receipts.id, id))).returning({ id: receipts.id });
  if (deleted.length === 0) throw new DomainError("Recibo não encontrado.");
}

const UNITS = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
// Singular e plural de cada grupo de três casas, da menor para a maior.
const SCALES: [string, string][] = [["", ""], ["mil", "mil"], ["milhão", "milhões"], ["bilhão", "bilhões"], ["trilhão", "trilhões"]];

// 1 a 999.
function underThousand(n: number): string {
  if (n === 100) return "cem";
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(HUNDREDS[hundreds]);
  if (rest) parts.push(rest < 20 ? UNITS[rest] : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? ` e ${UNITS[rest % 10]}` : ""}`);
  return parts.join(" e ");
}

// Número inteiro positivo por extenso. "e" só liga o último grupo quando ele é menor que 100 ou é uma centena cheia.
function integerInWords(n: number): string {
  const groups: number[] = [];
  for (let rest = n; rest > 0; rest = Math.floor(rest / 1000)) groups.push(rest % 1000);
  if (groups.length > SCALES.length) throw new DomainError("Valor grande demais para escrever por extenso.");
  const parts: { value: number; text: string }[] = [];
  for (let index = groups.length - 1; index >= 0; index--) {
    const value = groups[index];
    if (value === 0) continue;
    const [singular, plural] = SCALES[index];
    const scale = index === 0 ? "" : index === 1 ? "mil" : value === 1 ? singular : plural;
    // "mil" sozinho, não "um mil".
    const words = index === 1 && value === 1 ? "" : underThousand(value);
    parts.push({ value, text: [words, scale].filter(Boolean).join(" ") });
  }
  let text = "";
  parts.forEach((part, position) => {
    if (position === 0) text = part.text;
    else text += position === parts.length - 1 && (part.value < 100 || part.value % 100 === 0) ? ` e ${part.text}` : ` ${part.text}`;
  });
  return text;
}

export function valorPorExtenso(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new DomainError("Valor inválido para escrever por extenso.");
  const reais = Math.floor(cents / 100);
  const centavos = cents % 100;
  const centavosText = `${integerInWords(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`;
  if (reais === 0) return centavos === 0 ? "zero reais" : centavosText;
  // De um milhão em diante, valor redondo leva "de": "um milhão de reais".
  const connector = reais >= 1_000_000 && reais % 1_000_000 === 0 ? " de" : "";
  const reaisText = `${integerInWords(reais)}${connector} ${reais === 1 ? "real" : "reais"}`;
  return centavos === 0 ? reaisText : `${reaisText} e ${centavosText}`;
}

export const RECEIPT_PLACEHOLDERS = ["cliente", "documento", "valor", "valor_extenso", "referente", "data", "cidade"] as const;

// Dados do recibo que preenchem as lacunas. `city` vem do endereço da empresa (ver cityFromAddress).
export type ReceiptView = { amountCents: number; clientName: string; clientDocument: string; description: string; paidOn: string; city?: string };

const BRAZIL_STATES = new Set(["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"]);

// Cidade de um endereço livre como "Rua A, 10, Centro, Manaus - AM": a parte logo antes da sigla do estado.
// Sem sigla de estado reconhecível, devolve vazio, para nunca confundir rua com cidade.
export function cityFromAddress(address: string): string {
  const parts = address
    .replace(/\d{5}-?\d{3}/g, " ")
    .split(/[,;\n/]|\s+[-–]\s+|-(?=[A-Za-z]{2}\s*$)/)
    .map((part) => part.trim())
    .filter(Boolean);
  for (let index = parts.length - 1; index > 0; index--) {
    if (BRAZIL_STATES.has(parts[index].toUpperCase()) && parts[index].length === 2) {
      const city = parts[index - 1];
      return /^\d+$/.test(city) ? "" : city;
    }
  }
  return "";
}

const DOCUMENT_PHRASE = /,?[ \t]*(?:inscrit[oa]\(?a?\)?[ \t]+no[ \t]+)?CPF\/CNPJ[ \t]+(?:sob[ \t]+o[ \t]+)?n[ºo°][ \t]*\{documento\}/gi;

// Preenche as lacunas do template. Lacuna desconhecida fica como está; template vazio usa o padrão.
export function renderReceiptText(template: string, data: ReceiptView): string {
  let text = template.trim() || DEFAULT_RECEIPT_TEXT;
  const document = data.clientDocument.trim();
  const city = (data.city ?? "").trim();
  if (!document) {
    // Sem documento, some o trecho "CPF/CNPJ nº ..." (e a forma antiga, "inscrito(a) no CPF/CNPJ sob o nº ..."); sobrando só a lacuna, ela some e a pontuação é arrumada.
    text = text.replace(DOCUMENT_PHRASE, "").replace(/[ \t]*\{documento\}/g, "");
  }
  // Sem cidade, some "{cidade}, " (ou "{cidade}" sozinha).
  if (!city) text = text.replace(/\{cidade\}[ \t]*[,-]?[ \t]*/g, "");
  const values: Record<string, string> = {
    cliente: data.clientName,
    documento: document,
    valor: formatBRL(cents(data.amountCents)),
    valor_extenso: valorPorExtenso(data.amountCents),
    referente: data.description,
    data: formatDateBR(data.paidOn),
    cidade: city,
  };
  // Uma só passada: um valor que contenha "{valor}" não é substituído de novo.
  text = text.replace(/\{([a-z_]+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? values[name] : match));
  return text.replace(/[ \t]+([,.;])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
}

// Corpo do recibo, o mesmo na tela e no PDF: o texto do recibo, senão o da empresa, senão o padrão.
// Um texto antigo, sem nenhuma lacuna (ex.: "Declaramos quitação plena."), não traz cliente nem valor:
// vale como complemento, depois do texto padrão, para o recibo nunca ficar sem essas informações.
export function receiptBody(receipt: ReceiptView & { text: string }, org: { receiptText: string; address: string }): string {
  const data = { ...receipt, city: cityFromAddress(org.address) };
  const custom = receipt.text.trim() || org.receiptText.trim();
  if (!custom) return renderReceiptText(DEFAULT_RECEIPT_TEXT, data);
  const hasPlaceholder = RECEIPT_PLACEHOLDERS.some((name) => custom.includes(`{${name}}`));
  return hasPlaceholder ? renderReceiptText(custom, data) : `${renderReceiptText(DEFAULT_RECEIPT_TEXT, data)}\n\n${custom}`;
}