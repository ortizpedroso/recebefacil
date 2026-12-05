import { createHmac, timingSafeEqual } from "node:crypto";
import { masterSecret, signToken } from "./secret";

export type ShortTarget = { kind: "charge" | "product" | "quote"; id: string };

const PREFIX = { charge: "c", product: "p", quote: "q" } as const;
const KIND_OF: Record<string, ShortTarget["kind"]> = { c: "charge", p: "product", q: "quote" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAC_BYTES = 6;
const BODY_LENGTH = 22;
const MAC_LENGTH = 8;

function mac(prefix: string, body: string, secret: string) {
  return createHmac("sha256", secret).update(`short:${prefix}${body}`).digest().subarray(0, MAC_BYTES).toString("base64url");
}

// Link curto sem tabela: tipo, o id em binário e um trecho da assinatura. Quem não tem a assinatura certa não passa de 404.
// Id que não é UUID (dados antigos ou de teste) devolve null e quem chama cai no link longo.
export function shortCode(target: ShortTarget, secret: string = masterSecret()): string | null {
  if (!UUID.test(target.id)) return null;
  const body = Buffer.from(target.id.replaceAll("-", ""), "hex").toString("base64url");
  const prefix = PREFIX[target.kind];
  return `${prefix}${body}${mac(prefix, body, secret)}`;
}

export function readShortCode(code: string, secret: string = masterSecret()): ShortTarget | null {
  if (code.length !== 1 + BODY_LENGTH + MAC_LENGTH) return null;
  const prefix = code.slice(0, 1);
  const kind = KIND_OF[prefix];
  if (!kind) return null;
  const body = code.slice(1, 1 + BODY_LENGTH);
  const given = Buffer.from(code.slice(1 + BODY_LENGTH));
  const expected = Buffer.from(mac(prefix, body, secret));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const hex = Buffer.from(body, "base64url").toString("hex");
  if (hex.length !== 32) return null;
  return { kind, id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` };
}

// O link que o cliente recebe. Id antigo ou de teste cai no link longo, que continua válido.
export function chargeLink(origin: string, chargeId: string): string {
  const code = shortCode({ kind: "charge", id: chargeId });
  return code ? `${origin}/p/${code}` : `${origin}/pagar/${signToken(chargeId)}`;
}

// O link do orçamento só existe para ids gerados pelo sistema (UUID), então não tem fallback longo.
export function quoteLink(origin: string, quoteId: string): string {
  const code = shortCode({ kind: "quote", id: quoteId });
  if (!code) throw new Error("Orçamento com id inválido.");
  return `${origin}/o/${code}`;
}
