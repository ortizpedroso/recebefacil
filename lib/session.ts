import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { actorMember } from "./actor";
import { type Role } from "./access";
import { SESSION_COOKIE, userFromToken } from "./auth";
import { getDb, type DB } from "./db";
import { type organizations } from "./schema";
import { ensureOrganization, organizationFor } from "./tenant";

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
  emailVerified: boolean;
  // E-mail que casa com a linha de membro ativa (usado para reconhecer o ator ao editar/excluir a equipe).
  actorEmail: string;
};

const DEMO_PROFILE = { profileName: "Camila Mendes", profileRole: "Gestora Comercial e Financeira", profileEmail: "camila@exemplo.com", showAvatar: true };


// Quem tem o cookie de sessão vê o site com atalho para o painel. Não confere o token: uma sessão vencida cai em /sair ao abrir o painel.
export async function hasSessionCookie(): Promise<boolean> {
  return (await cookies()).has(SESSION_COOKIE);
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
    return { db, org, userName: "Visitante", publicDemo: true, role, permissions, viewerEmail: "", emailVerified: false, actorEmail: "camila@exemplo.com", ...DEMO_PROFILE };
  }
  const { org, owner } = await organizationFor(db, user);
  const { role, permissions } = await actorMember(db, org.id, user.email, owner);
  return { db, org, userName: user.name, publicDemo: false, role, permissions, viewerEmail: user.email, emailVerified: user.emailVerified, actorEmail: user.email, profileName: user.name, profileRole: "Conta", profileEmail: user.email, showAvatar: false };
}
