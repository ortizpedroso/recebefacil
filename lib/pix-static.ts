// Pix copia e cola estático (BR Code, padrão EMV do Banco Central) com a chave do lojista e o valor já preenchido.
// Só gera quando a chave tem formato inequívoco: telefone com +55, e-mail, chave aleatória, CPF com pontos ou CNPJ.
// Onze dígitos soltos podem ser CPF ou celular, e um código com a chave errada mandaria o dinheiro para outra pessoa.

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

export function crc16(payload: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(payload, "utf8")) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const ascii = (value: string, max: number) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, max);

export function pixKeyOf(raw: string): string | null {
  const key = raw.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) return key.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) return key.toLowerCase();
  if (/^\+55[\s\d()-]+$/.test(key)) {
    const digits = key.replace(/\D/g, "");
    return digits.length === 12 || digits.length === 13 ? `+${digits}` : null;
  }
  if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(key)) return key.replace(/\D/g, "");
  if (/^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(key) && key.replace(/\D/g, "").length === 14) return key.replace(/\D/g, "");
  return null;
}

export function staticPixPayload(input: { key: string; merchant: string; amountCents: number; city?: string; txid?: string }): string | null {
  const key = pixKeyOf(input.key);
  const merchant = ascii(input.merchant, 25);
  if (!key || !merchant || !Number.isInteger(input.amountCents) || input.amountCents <= 0) return null;
  const txid = (input.txid ?? "***").replace(/[^A-Za-z0-9*]/g, "").slice(0, 25) || "***";
  const body =
    field("00", "01") +
    field("26", field("00", "br.gov.bcb.pix") + field("01", key)) +
    field("52", "0000") +
    field("53", "986") +
    field("54", (input.amountCents / 100).toFixed(2)) +
    field("58", "BR") +
    field("59", merchant) +
    field("60", ascii(input.city ?? "", 15) || "BRASIL") +
    field("62", field("05", txid)) +
    "6304";
  return body + crc16(body);
}
