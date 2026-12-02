import assert from "node:assert/strict";
import test from "node:test";
import { DomainError } from "./errors";
import { jevDecide, JevError, type JevQuestion } from "./jev";
import { loadPlatformSettings, saveJevApiKey } from "./platform-settings";
import { platformSettings } from "./schema";
import { testDatabase } from "./test-support";

// Abrir o banco leva alguns segundos, então os testes dividem um só e recomeçam a configuração da plataforma.
let shared: ReturnType<typeof testDatabase> | undefined;
async function freshDb() {
  shared ??= testDatabase("recebefacil-jev-");
  const db = await shared;
  await db.delete(platformSettings);
  return db;
}

const questions: Record<string, JevQuestion> = {
  risco: { type: "noul", instructions: "Qual o risco de inadimplência?" },
  faixa: { type: "choice", instructions: "Em qual faixa o cliente está?", options: { a: "Baixa", b: "Média", c: "Alta" } },
  confianca: { type: "score", instructions: "Qual a confiança?", levels: ["baixa", "media", "alta"] },
};

test("jevDecide faz o POST no endpoint do Jev, envia a chave e devolve as respostas parseadas", async () => {
  const db = await freshDb();
  await saveJevApiKey(db, "jev-key-1234", "dono");
  assert.ok(!JSON.stringify(await loadPlatformSettings(db)).includes("jev-key-1234"), "a chave do Jev fica cifrada em repouso");

  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    const body = { answers: { risco: 0.9, faixa: { a: 0.2, b: 0.5, c: 0.3 }, confianca: { baixa: 0.1, media: 0.4, alta: 0.5 } } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  const result = await jevDecide(db, { cliente: "maria" }, questions, fetchMock);

  assert.deepEqual(result, { answers: { risco: 0.9, faixa: { a: 0.2, b: 0.5, c: 0.3 }, confianca: { baixa: 0.1, media: 0.4, alta: 0.5 } } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.typesafe.ai/v1/systemone");
  assert.equal(new Headers(calls[0].init.headers).get("authorization"), "Bearer jev-key-1234");
  const sent = JSON.parse(String(calls[0].init.body)) as { model: string; state: unknown; questions: unknown };
  assert.equal(sent.model, "jev-latest");
  assert.deepEqual(sent.state, { cliente: "maria" });
  assert.deepEqual(sent.questions, questions);
});

test("sem chave configurada, jevDecide lança erro de domínio claro e não toca na rede", async () => {
  const db = await freshDb();
  let called = false;
  const fetchMock = (async () => {
    called = true;
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  await assert.rejects(
    () => jevDecide(db, "estado", questions, fetchMock),
    (error) => error instanceof DomainError && error.message === "Configure a chave da API do Jev.",
  );
  assert.equal(called, false, "sem chave não há chamada de rede");
});

test("erro de rede vira JevError de rede com mensagem clara", async () => {
  const db = await freshDb();
  await saveJevApiKey(db, "jev-key-1234", "dono");
  const fetchMock = (async () => {
    throw new TypeError("falha de rede simulada");
  }) as typeof fetch;
  await assert.rejects(
    () => jevDecide(db, "estado", questions, fetchMock),
    (error) => error instanceof JevError && error.kind === "network",
  );
});
