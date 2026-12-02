// Limite dos formulários públicos do link de produto: no máximo 10 envios por hora para o mesmo IP.
// Fica em memória (sem captcha nesta entrega): reiniciar o servidor zera a contagem, e cada instância conta sozinha.
export const SUBMIT_LIMIT = 10;
export const SUBMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_TRACKED_IPS = 10_000;

const globalHits = globalThis as unknown as { recebefacilSubmitHits?: Map<string, number[]> };

function hits(): Map<string, number[]> {
  return (globalHits.recebefacilSubmitHits ??= new Map());
}

// Conta o envio e devolve true se ainda cabe no limite. Envio recusado não conta, então quem insiste não prolonga o próprio bloqueio.
export function allowSubmission(ip: string, now: Date = new Date()): boolean {
  const map = hits();
  const at = now.getTime();
  const recent = (map.get(ip) ?? []).filter((time) => time > at - SUBMIT_WINDOW_MS);
  if (recent.length >= SUBMIT_LIMIT) {
    map.set(ip, recent);
    return false;
  }
  recent.push(at);
  map.set(ip, recent);
  if (map.size > MAX_TRACKED_IPS) {
    for (const [key, times] of map) {
      if (times.every((time) => time <= at - SUBMIT_WINDOW_MS)) map.delete(key);
    }
  }
  return true;
}
