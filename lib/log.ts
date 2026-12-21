import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { errorEvents } from "./schema";

// Segredo nunca em log (spec v2): mensagem de erro pode carregar chave, token
// ou senha vindos de uma resposta externa. Redige antes de gravar ou imprimir.
const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redigido]"],
  [/\b(api[_-]?key|access[_-]?token|token|secret|password|senha|authorization)\b\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1=[redigido]"],
  [/\$aact_[A-Za-z0-9._-]+/g, "[redigido]"], // chave de API do Asaas
  [/\bsk_(live|test)_[A-Za-z0-9]+/g, "[redigido]"],
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

export async function logError(db: DB, organizationId: string | null, scope: string, error: unknown) {
  const message = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 500);
  console.error(JSON.stringify({ scope, message, at: new Date().toISOString() }));
  if (!organizationId) return;
  await db.insert(errorEvents).values({
    id: randomUUID(),
    organizationId,
    scope,
    message,
    createdAt: new Date().toISOString(),
  });
}

// Aviso de operação que se repara sozinha (reconciliação, aviso ao Asaas): vai só ao log, sem sujar a tabela de erros.
export function logWarning(scope: string, error: unknown) {
  const message = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 300);
  console.warn(JSON.stringify({ scope, message, at: new Date().toISOString() }));
}
