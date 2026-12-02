import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { canMember, isGrantable, isRole, parsePermissions, roleGrants, type Role } from "./access";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { members } from "./schema";

export type MemberInput = { name: string; email: string; role: string; permissions?: string[] };

// Quem executa a ação de equipe: o e-mail que casa com a linha de membro ativa e o papel + extras da sessão.
export type Actor = { email: string; role: Role; permissions?: string | null };

// Só as extras que o administrador pode dar entram. Texto fora da lista é recusado, não ignorado em silêncio.
export function serializePermissions(list: unknown): string {
  if (list === undefined || list === null) return "[]";
  if (!Array.isArray(list) || !list.every((item) => typeof item === "string" && isGrantable(item))) throw new DomainError("Permissão extra inválida.");
  return JSON.stringify([...new Set(list as string[])]);
}

// Cadastrar ou editar exige escolher pelo menos uma permissão extra. Só quem não manda a lista (edição que não mexe nas extras) escapa.
export function requireExtraPermissions(serialized: string): string {
  if (serialized === "[]") throw new DomainError("Marque pelo menos uma permissão extra.");
  return serialized;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseMember(input: MemberInput): { name: string; email: string; role: Role; permissions?: string } {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (name.length < 2) throw new DomainError("Informe o nome.");
  if (!EMAIL.test(email)) throw new DomainError("Informe um e-mail válido.");
  if (!isRole(input.role)) throw new DomainError("Escolha o que a pessoa pode fazer.");
  const parsed = { name: name.slice(0, 120), email: email.slice(0, 200), role: input.role };
  // Sem a lista, a edição não mexe nas extras que a pessoa já tem.
  return input.permissions === undefined ? parsed : { ...parsed, permissions: requireExtraPermissions(serializePermissions(input.permissions)) };
}

// Ninguém concede uma permissão (ou um papel) que não tem: cada permissão do papel e cada extra são conferidas no ator.
function assertCanGrant(actor: Actor, nextRole: Role, serializedPermissions?: string) {
  for (const permission of roleGrants(nextRole)) {
    if (!canMember(actor, permission)) throw new DomainError("Seu papel não pode conceder este papel.");
  }
  if (serializedPermissions !== undefined) {
    for (const permission of parsePermissions(serializedPermissions)) {
      if (!isGrantable(permission)) throw new DomainError("Permissão extra inválida.");
      if (!canMember(actor, permission)) throw new DomainError("Seu papel não pode conceder esta permissão.");
    }
  }
}

// Ninguém rebaixa nem exclui alguém de nível superior: o ator precisa ter as permissões do papel ATUAL do alvo.
// Só isso já impede um operador com "equipe.convidar" de mexer num administrador.
function assertCanManage(actor: Actor, currentRole: string) {
  if (!isRole(currentRole)) return;
  for (const permission of roleGrants(currentRole)) {
    if (!canMember(actor, permission)) throw new DomainError("Seu papel não pode alterar alguém com mais acesso que você.");
  }
}

// Ninguém altera o próprio registro (papel, e-mail ou extras). Só o nome pode ser corrigido por si mesmo.
function assertNotSelfEdit(target: { email: string; role: string; permissions: string }, actor: Actor, next: { email: string; role: Role; permissions?: string }) {
  if (target.email.toLowerCase() !== actor.email.toLowerCase()) return;
  const changed = next.role !== target.role || next.email !== target.email.toLowerCase() || (next.permissions !== undefined && next.permissions !== target.permissions);
  if (changed) throw new DomainError("Você não pode editar o seu próprio papel, e-mail ou permissões.");
}

async function teamOf(db: DB, organizationId: string) {
  return db.select().from(members).where(eq(members.organizationId, organizationId));
}

// A empresa nunca fica sem alguém que possa administrar a equipe e a assinatura.
function keepsAnAdmin(team: { id: string; role: string; active: boolean }[], changedId: string, nextRole: Role | null): boolean {
  return team.some((member) => member.active && (member.id === changedId ? nextRole === "administrador" : member.role === "administrador"));
}

// Serializa a checagem "a empresa não fica sem administrador" por empresa: dois convites/edições/exclusões
// simultâneos não podem zerar os administradores (ver lib/tenant.ts, que usa o mesmo padrão para criar a empresa).
function lockTeam(scoped: DB, organizationId: string) {
  return scoped.execute(sql`select pg_advisory_xact_lock(hashtext('team:' || ${organizationId}))`);
}

export async function inviteMember(db: DB, organizationId: string, actor: Actor, input: MemberInput): Promise<void> {
  const next = parseMember(input);
  assertCanGrant(actor, next.role, next.permissions);
  await db.transaction(async (tx) => {
    const scoped = tx as unknown as DB;
    await lockTeam(scoped, organizationId);
    const team = await teamOf(scoped, organizationId);
    if (team.some((member) => member.email.toLowerCase() === next.email)) throw new DomainError("Já existe alguém na equipe com este e-mail.");
    await scoped.insert(members).values({ id: randomUUID(), organizationId, name: next.name, email: next.email, role: next.role, permissions: next.permissions ?? "[]", active: true });
  });
}

export async function updateMember(db: DB, organizationId: string, actor: Actor, memberId: string, input: MemberInput): Promise<void> {
  await db.transaction(async (tx) => {
    const scoped = tx as unknown as DB;
    await lockTeam(scoped, organizationId);
    const team = await teamOf(scoped, organizationId);
    const target = team.find((member) => member.id === memberId);
    if (!target) throw new DomainError("Pessoa não encontrada.");
    // M1: só se pode alterar alguém de nível igual ou inferior ao seu.
    assertCanManage(actor, target.role);
    // B4: o formulário sempre manda permissions; para si mesmo, uma lista igual à atual (mesmo vazia) é um no-op,
    // então a edição do próprio nome não esbarra em "marque ao menos uma permissão extra".
    const self = target.email.toLowerCase() === actor.email.toLowerCase();
    const unchangedSelfExtras = self && input.permissions !== undefined && serializePermissions(input.permissions) === target.permissions;
    const next = parseMember(unchangedSelfExtras ? { ...input, permissions: undefined } : input);
    assertNotSelfEdit(target, actor, next);
    assertCanGrant(actor, next.role, next.permissions);
    if (team.some((member) => member.id !== memberId && member.email.toLowerCase() === next.email)) throw new DomainError("Já existe alguém na equipe com este e-mail.");
    if (!keepsAnAdmin(team, memberId, next.role)) throw new DomainError("A empresa precisa de um administrador.");
    await scoped.update(members).set(next).where(and(eq(members.organizationId, organizationId), eq(members.id, memberId)));
  });
}

export async function removeMember(db: DB, organizationId: string, actor: Actor, memberId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const scoped = tx as unknown as DB;
    await lockTeam(scoped, organizationId);
    const team = await teamOf(scoped, organizationId);
    const target = team.find((member) => member.id === memberId);
    if (!target) throw new DomainError("Pessoa não encontrada.");
    // M1: só se pode excluir alguém de nível igual ou inferior ao seu.
    assertCanManage(actor, target.role);
    if (actor.email && target.email.toLowerCase() === actor.email.toLowerCase()) throw new DomainError("Você não pode excluir a si mesmo. Peça a outro administrador.");
    if (!keepsAnAdmin(team, memberId, null)) throw new DomainError("A empresa precisa de um administrador.");
    await scoped.delete(members).where(and(eq(members.organizationId, organizationId), eq(members.id, memberId)));
  });
}
