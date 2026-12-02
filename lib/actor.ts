import { eq } from "drizzle-orm";
import { isRole, type Role } from "./access";
import type { DB } from "./db";
import { members } from "./schema";

// Resolve o papel e as permissões extras do ator pela linha de membro ativa que casa com o e-mail.
// Sem linha ativa, o usuário não tem acesso: cai no papel de menor privilégio, nunca em administrador.
// O dono da organização (vínculo pelo viewerKey/sub) é a exceção: nunca é rebaixado, mesmo que o e-mail
// não bata com a linha de membro (e-mail trocado, ausente ou criado com outro valor).
export async function actorMember(db: DB, organizationId: string, email: string, isOwner = false): Promise<{ role: Role; permissions: string }> {
  if (isOwner) return { role: "administrador", permissions: "[]" };
  const rows = await db.select().from(members).where(eq(members.organizationId, organizationId));
  const match = rows.find((row) => row.active && row.email.toLowerCase() === email.toLowerCase());
  if (match && isRole(match.role)) return { role: match.role, permissions: match.permissions };
  return { role: "operador", permissions: "[]" };
}
