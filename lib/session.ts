import { headers } from "next/headers";
import { getIdentity } from "../cursor/identity";
import { actorMember } from "./actor";
import { type Role } from "./access";
import { getDb, type DB } from "./db";
import { acceptsSimulatedViewer } from "./platform-owner";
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
  simulatedViewer: boolean;
};

function profileFor(name: string, demo: boolean) {
  if (!demo) {
    return { profileName: name, profileRole: "Conta", profileEmail: "", showAvatar: false };
  }
  return {
    profileName: "Camila Mendes",
    profileRole: "Gestora Comercial e Financeira",
    profileEmail: "camila@exemplo.com",
    showAvatar: true,
  };
}

export async function requireSession(): Promise<Session> {
  const headerList = await headers();
  const identity = await getIdentity({ headers: { get: (name: string) => headerList.get(name) } });
  const db = await getDb();
  if (!identity.verified || (identity.simulated && !acceptsSimulatedViewer())) {
    const org = await ensureOrganization(db, "public:demonstracao", "Visitante");
    if (!org) throw new Error("Organização indisponível.");
    const { role, permissions } = await actorMember(db, org.id, "camila@exemplo.com");
    return { db, org, userName: "Visitante", publicDemo: true, role, permissions, viewerEmail: "", actorEmail: "camila@exemplo.com", simulatedViewer: false, ...profileFor("Visitante", true) };
  }
  const viewerKey = `${identity.stage}:${identity.sub}`;
  const userEmail = identity.email || "voce@exemplo.com";
  const org = await ensureOrganization(db, viewerKey, identity.name || identity.email || "Conta", userEmail);
  if (!org) throw new Error("Organização indisponível.");
  const userName = identity.name || identity.email || "Conta";
  const actorEmail = userEmail;
  // O dono é quem criou a organização (viewerKey = stage:sub). Nunca é rebaixado por e-mail trocado ou ausente.
  const { role, permissions } = await actorMember(db, org.id, actorEmail, org.viewerKey === viewerKey);
  return { db, org, userName, publicDemo: false, role, permissions, viewerEmail: identity.email, actorEmail, simulatedViewer: identity.simulated, ...profileFor(userName, identity.simulated) };
}
