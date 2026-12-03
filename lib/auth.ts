import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { DB } from "./db";
import { DomainError } from "./errors";
import { emailVerifications, passwordResets, userSessions, users } from "./schema";

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const SESSION_COOKIE = "rf_session";
export const SESSION_DAYS = 30;
export const MIN_PASSWORD = 8;
const KEY_LENGTH = 64;

export type User = { id: string; email: string; name: string; emailVerified: boolean };

const userColumns = { id: users.id, email: users.email, name: users.name, emailVerifiedAt: users.emailVerifiedAt };
const toUser = (row: { id: string; email: string; name: string; emailVerifiedAt: string | null }): User => ({ id: row.id, email: row.email, name: row.name, emailVerified: row.emailVerifiedAt !== null });

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, key] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64url");
  const given = await scrypt(password, Buffer.from(salt, "base64url"), expected.length);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Quem não tem conta gasta o mesmo tempo de quem erra a senha, para o tempo de resposta não revelar quais e-mails existem.
const DUMMY_HASH = hashPassword(randomBytes(12).toString("hex"));

export async function createUser(db: DB, input: { name: string; email: string; password: string; verified?: boolean }, now = new Date()): Promise<User> {
  const name = input.name.trim();
  const email = normalizeEmail(input.email);
  if (name.length < 2) throw new DomainError("Informe seu nome.");
  if (!EMAIL.test(email)) throw new DomainError("Informe um e-mail válido.");
  if (input.password.length < MIN_PASSWORD) throw new DomainError(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
  const [taken] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
  if (taken) throw new DomainError("Já existe uma conta com este e-mail. Entre com sua senha.");
  const user: User = { id: randomUUID(), email, name, emailVerified: Boolean(input.verified) };
  await db.insert(users).values({ id: user.id, email, name, passwordHash: await hashPassword(input.password), emailVerifiedAt: input.verified ? now.toISOString() : null, createdAt: now.toISOString() });
  return user;
}

export async function authenticate(db: DB, emailInput: string, password: string): Promise<User | null> {
  const email = normalizeEmail(emailInput);
  const [row] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
  if (!row) {
    await verifyPassword(password, await DUMMY_HASH);
    return null;
  }
  if (!(await verifyPassword(password, row.passwordHash))) return null;
  return toUser(row);
}

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

// O cookie leva o token cru; o banco guarda só o hash, então um vazamento do banco não abre sessões.
export async function createSession(db: DB, userId: string, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.delete(userSessions).where(and(eq(userSessions.userId, userId), lt(userSessions.expiresAt, now.toISOString())));
  await db.insert(userSessions).values({ id: randomUUID(), userId, tokenHash: tokenHash(token), expiresAt: expiresAt.toISOString(), createdAt: now.toISOString() });
  return { token, expiresAt };
}

export async function userFromToken(db: DB, token: string | undefined, now = new Date()): Promise<User | null> {
  if (!token) return null;
  const [row] = await db
    .select(userColumns)
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(and(eq(userSessions.tokenHash, tokenHash(token)), gt(userSessions.expiresAt, now.toISOString())));
  return row ? toUser(row) : null;
}

export async function endSession(db: DB, token: string | undefined): Promise<void> {
  if (token) await db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash(token)));
}

// O e-mail ainda não é verificado. Por isso um e-mail da lista de donos só cria conta com o código do dono.
export function ownerCodeOk(email: string, code: string, env: Record<string, string | undefined> = process.env): boolean {
  const owners = (env.PLATFORM_OWNER_EMAILS ?? "").split(",").map(normalizeEmail).filter(Boolean);
  if (!owners.includes(normalizeEmail(email))) return true;
  const expected = env.PLATFORM_OWNER_CODE ?? "";
  if (expected.length < 12) return false;
  const a = Buffer.from(code.trim());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isOwnerEmail(email: string, env: Record<string, string | undefined> = process.env): boolean {
  const owners = (env.PLATFORM_OWNER_EMAILS ?? "").split(",").map(normalizeEmail).filter(Boolean);
  return owners.includes(normalizeEmail(email));
}

export const RESET_MINUTES = 60;

// Devolve o link só para quem tem conta; quem chama responde igual nos dois casos, para não revelar quais e-mails existem.
export async function createPasswordReset(db: DB, emailInput: string, origin: string, now = new Date()): Promise<{ user: User; link: string } | null> {
  const email = normalizeEmail(emailInput);
  const [row] = await db.select(userColumns).from(users).where(sql`lower(${users.email}) = ${email}`);
  if (!row) return null;
  const token = randomBytes(32).toString("base64url");
  await db.delete(passwordResets).where(eq(passwordResets.userId, row.id));
  await db.insert(passwordResets).values({
    id: randomUUID(),
    userId: row.id,
    tokenHash: tokenHash(token),
    expiresAt: new Date(now.getTime() + RESET_MINUTES * 60 * 1000).toISOString(),
    createdAt: now.toISOString(),
  });
  return { user: toUser(row), link: `${origin.replace(/\/$/, "")}/redefinir-senha?token=${token}` };
}

export function resetEmailText(name: string, link: string): string {
  return [
    `Olá, ${name.split(" ")[0]}!`,
    "",
    "Recebemos um pedido para trocar a senha da sua conta no RecebeFácil.",
    `Para criar uma senha nova, abra este link em até ${RESET_MINUTES} minutos:`,
    link,
    "",
    "Se não foi você, ignore este e-mail. Sua senha continua a mesma.",
  ].join("\n");
}

// O link vale uma vez. Trocar a senha encerra todas as sessões abertas, inclusive a de quem tinha a senha antiga.
export async function resetPassword(db: DB, token: string, password: string, now = new Date()): Promise<User> {
  if (password.length < MIN_PASSWORD) throw new DomainError(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
  const [reset] = await db
    .select()
    .from(passwordResets)
    .where(and(eq(passwordResets.tokenHash, tokenHash(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, now.toISOString())));
  if (!reset) throw new DomainError("Este link expirou ou já foi usado. Peça um novo.");
  const claimed = await db
    .update(passwordResets)
    .set({ usedAt: now.toISOString() })
    .where(and(eq(passwordResets.id, reset.id), isNull(passwordResets.usedAt)))
    .returning({ id: passwordResets.id });
  if (claimed.length === 0) throw new DomainError("Este link expirou ou já foi usado. Peça um novo.");
  await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, reset.userId));
  await db.delete(userSessions).where(eq(userSessions.userId, reset.userId));
  // O link chegou na caixa de e-mail: trocar a senha por ele também confirma o e-mail.
  await db.update(users).set({ emailVerifiedAt: now.toISOString() }).where(and(eq(users.id, reset.userId), isNull(users.emailVerifiedAt)));
  const [user] = await db.select(userColumns).from(users).where(eq(users.id, reset.userId));
  return toUser(user);
}

export const VERIFY_DAYS = 7;

export async function createEmailVerification(db: DB, user: User, origin: string, now = new Date()): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.delete(emailVerifications).where(eq(emailVerifications.userId, user.id));
  await db.insert(emailVerifications).values({
    id: randomUUID(),
    userId: user.id,
    tokenHash: tokenHash(token),
    expiresAt: new Date(now.getTime() + VERIFY_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: now.toISOString(),
  });
  return `${origin.replace(/\/$/, "")}/confirmar-email?token=${token}`;
}

export function verifyEmailText(name: string, link: string): string {
  return [`Olá, ${name.split(" ")[0]}!`, "", "Confirme seu e-mail no RecebeFácil abrindo este link:", link, "", "Se você não criou uma conta, ignore este e-mail."].join("\n");
}

// Uso único. Confirmar de novo um e-mail já confirmado não muda nada.
export async function confirmEmail(db: DB, token: string, now = new Date()): Promise<User> {
  const [row] = await db
    .update(emailVerifications)
    .set({ usedAt: now.toISOString() })
    .where(and(eq(emailVerifications.tokenHash, tokenHash(token)), isNull(emailVerifications.usedAt), gt(emailVerifications.expiresAt, now.toISOString())))
    .returning({ userId: emailVerifications.userId });
  if (!row) throw new DomainError("Este link expirou ou já foi usado. Peça um novo no painel.");
  await db.update(users).set({ emailVerifiedAt: now.toISOString() }).where(and(eq(users.id, row.userId), isNull(users.emailVerifiedAt)));
  const [user] = await db.select(userColumns).from(users).where(eq(users.id, row.userId));
  return toUser(user);
}
