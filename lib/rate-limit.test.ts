import assert from "node:assert/strict";
import test from "node:test";
import { ipFromForwarded } from "./client-ip";
import { allowAttempt, recentAttempts, recordAttempt, SIGN_IN_ACCOUNT } from "./rate-limit";
import { testDatabase } from "./test-support";

test("o IP é o que o proxy confiável escreveu, e sem proxy o cabeçalho não vale", () => {
  assert.equal(ipFromForwarded("1.1.1.1, 203.0.113.9", 1), "203.0.113.9", "o visitante forja só o que vem antes");
  assert.equal(ipFromForwarded("1.1.1.1, 203.0.113.9, 10.0.0.2", 2), "203.0.113.9");
  assert.equal(ipFromForwarded("203.0.113.9", 0), null);
  assert.equal(ipFromForwarded(null, 1), null);
});

test("o limite vale para qualquer instância que use o mesmo banco e expira com a janela", async () => {
  const db = await testDatabase();
  const now = new Date("2026-12-03T12:00:00Z");
  const window = { limit: 2, ms: 60_000 };
  assert.equal(await allowAttempt(db, "k", window, now), true);
  assert.equal(await allowAttempt(db, "k", window, now), true);
  assert.equal(await allowAttempt(db, "k", window, now), false);
  assert.equal(await allowAttempt(db, "outra", window, now), true, "cada chave tem a sua conta");
  assert.equal(await allowAttempt(db, "k", window, new Date(now.getTime() + 61_000)), true, "passada a janela, volta a passar");
});

test("a conta trava depois de 10 senhas erradas em 15 minutos", async () => {
  const db = await testDatabase();
  const now = new Date("2026-12-03T12:00:00Z");
  for (let n = 0; n < 10; n += 1) await recordAttempt(db, "entrar:conta:ana@loja.com", now);
  assert.equal(await recentAttempts(db, "entrar:conta:ana@loja.com", SIGN_IN_ACCOUNT, now), 10);
  assert.equal(await recentAttempts(db, "entrar:conta:ana@loja.com", SIGN_IN_ACCOUNT, new Date(now.getTime() + 16 * 60_000)), 0);
});
