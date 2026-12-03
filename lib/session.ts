import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { actorMember } from "./actor";
import { type Role } from "./access";
import { SESSION_COOKIE, userFromToken } from "./auth";
import { getDb, type DB } from "./db";
import { type organizations } from "./schema";
import { ensureOrganization } from "./tenant";

export type Session = {
  db: DB;
  org: typeof organizations.$inferSelect;
  userName: string;
  publicDemo: boolean;
  profileName: string;
  profileRole: string;
  profileEmail: string;
  showAvatar: boolean;
  role: Role;
  // Permissões extras do membro (JSON), além do papel. Use canMember(session, ...) para checar.
  permissions: string;
  viewerEmail: string;
  // E-mail que casa com a linha de membro ativa (usado para reconhecer o ator ao editar/excluir a equipe).
  actorEmail: string;
};

const DEMO_PROFILE = { profileName: "Camila Mendes", profileRole: "Gestora Comercial e Financeira", profileEmail: "camila@exemplo.com", showAvatar: true };

export function viewerKeyOf(userId: string): string {
  return `user:${userId}`;
}

export async function requireSession(): Promise<Session> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const db = await getDb();
  const user = await userFromToken(db, token);
  // Cookie de sessão que não vale mais (venceu, saiu em outro aparelho, trocou a senha) nunca cai na demonstração: o
  // formulário que a pessoa enviaria gravaria dados reais na empresa pública.
  if (token && !user) redirect("/sair?expirou=1");
  if (!user) {
    const org = await ensureOrganization(db, "public:demonstracao", "Visitante");
    if (!org) throw new Error("Organização indisponível.");
    const { role, permissions } = await actorMember(db, org.id, "camila@exemplo.com");
    return { db, org, userName: "Visitante", publicDemo: true, role, permissions, viewerEmail: "", actorEmail: "camila@exemplo.com", ...DEMO_PROFILE };
  }
  const viewerKey = viewerKeyOf(user.id);
  const org = await ensureOrganization(db, viewerKey, user.name, user.email);
  if (!org) throw new Error("Organização indisponível.");
  // O dono é quem criou a organização. Nunca é rebaixado por e-mail trocado.
  const { role, permissions } = await actorMember(db, org.id, user.email, org.viewerKey === viewerKey);
  return { db, org, userName: user.name, publicDemo: false, role, permissions, viewerEmail: user.email, actorEmail: user.email, profileName: user.name, profileRole: "Conta", profileEmail: user.email, showAvatar: false };
}
