import type { DB } from "./db";
import { DomainError } from "./errors";
import { loadJevApiKey } from "./platform-settings";

export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODEL = "jev-latest";

// O Jev recebe um estado qualquer (texto, objeto ou array) e devolve probabilidades por pergunta.
export type JevState = string | Record<string, unknown> | unknown[];

// Perguntas tipadas do Jev. As instruções orientam o modelo; choice e score levam as alternativas.
export type JevQuestion =
  | { type: "noul"; instructions: string }
  | { type: "choice"; instructions: string; options: Record<string, string> }
  | { type: "score"; instructions: string; levels: string[] };

// Para choice e score a resposta é uma probabilidade por opção/nível; para noul, um único número.
export type JevAnswers = Record<string, number | Record<string, number>>;
export type JevDecisionResponse = { answers: JevAnswers };

export type JevErrorKind = "network" | "auth" | "server" | "response";

// A mensagem já nasce limpa e em português, e nunca leva a chave.
export class JevError extends Error {
  constructor(
    readonly kind: JevErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "JevError";
  }
}

const FIXED_MESSAGES = {
  network: "Não foi possível falar com o Jev. Confira a conexão e tente de novo.",
  auth: "O Jev não aceitou a chave de API. Confira a chave salva na plataforma.",
  server: "O Jev está fora do ar agora. Tente de novo em instantes.",
  response: "O Jev respondeu algo que não esperávamos. Tente de novo.",
} as const;

function parseResponse(bodyText: string, status: number): JevDecisionResponse {
  if (!bodyText.trim()) return { answers: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    throw new JevError("response", FIXED_MESSAGES.response, status);
  }
  const answers = (parsed as { answers?: unknown } | null)?.answers;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || typeof answers !== "object" || answers === null) {
    throw new JevError("response", FIXED_MESSAGES.response, status);
  }
  return parsed as JevDecisionResponse;
}

// Sem chave configurada, nada vai para a rede: o erro é de domínio e deixa claro o passo seguinte.
export async function jevDecide(db: DB, state: JevState, questions: Record<string, JevQuestion>, fetchImpl: typeof fetch = fetch): Promise<JevDecisionResponse> {
  const apiKey = await loadJevApiKey(db);
  if (!apiKey) throw new DomainError("Configure a chave da API do Jev.");

  let response: Response;
  try {
    response = await fetchImpl(JEV_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "content-type": "application/json", "user-agent": "RecebeFacil" },
      body: JSON.stringify({ model: JEV_MODEL, state, questions }),
    });
  } catch (error) {
    if (error instanceof JevError) throw error;
    throw new JevError("network", FIXED_MESSAGES.network);
  }

  if (response.status === 401 || response.status === 403) throw new JevError("auth", FIXED_MESSAGES.auth, response.status);
  if (response.status >= 500) throw new JevError("server", FIXED_MESSAGES.server, response.status);

  let bodyText: string;
  try {
    bodyText = await response.text();
  } catch (error) {
    if (error instanceof JevError) throw error;
    throw new JevError("network", FIXED_MESSAGES.network);
  }

  if (!response.ok) throw new JevError("response", FIXED_MESSAGES.response, response.status);
  return parseResponse(bodyText, response.status);
}
