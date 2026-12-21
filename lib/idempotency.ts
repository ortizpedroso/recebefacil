import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { idempotencyKeys } from "./schema";

// Impressão estável do conteúdo da operação: mesma chave + mesmo conteúdo = replay;
// mesma chave + conteúdo diferente = erro, nunca uma segunda operação silenciosa.
export function fingerprintOf(value: unknown): string {
  const stable = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(stable);
    if (input && typeof input === "object") {
      return Object.fromEntries(
        Object.entries(input as Record<string, unknown>)
          .filter(([, entry]) => entry !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, entry]) => [key, stable(entry)]),
      );
    }
    return input;
  };
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}

// Dentro da transação da operação: devolve o id já criado num replay, ou null quando a
// chave foi reservada agora para o resourceId informado. Sem chave, não reserva nada.
export async function claimIdempotency(
  tx: DB,
  organizationId: string,
  scope: string,
  key: string | undefined,
  fingerprint: string,
  resourceId: string,
): Promise<string | null> {
  if (!key) return null;
  const [inserted] = await tx
    .insert(idempotencyKeys)
    .values({ id: randomUUID(), organizationId, scope, key, fingerprint, resourceId, createdAt: new Date().toISOString() })
    .onConflictDoNothing({ target: [idempotencyKeys.organizationId, idempotencyKeys.scope, idempotencyKeys.key] })
    .returning({ id: idempotencyKeys.id });
  if (inserted) return null;
  const [existing] = await tx
    .select()
    .from(idempotencyKeys)
    .where(and(eq(idempotencyKeys.organizationId, organizationId), eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
  if (!existing || existing.fingerprint !== fingerprint) {
    throw new DomainError("A mesma chave veio com outro conteúdo. Recarregue a página e tente de novo.");
  }
  return existing.resourceId;
}
