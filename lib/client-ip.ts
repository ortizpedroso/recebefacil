import { headers } from "next/headers";

// O IP do visitante é a entrada de x-forwarded-for que o último proxy confiável escreveu. TRUSTED_PROXY_HOPS diz quantos
// proxies há na frente (1 na Vercel ou atrás de um nginx); 0 quando o app recebe o visitante direto, e aí o cabeçalho
// é forjável e o limite por IP fica desligado, valendo só o limite por conta.
export function ipFromForwarded(forwarded: string | null, hops: number): string | null {
  if (!Number.isInteger(hops) || hops <= 0) return null;
  const list = (forwarded ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  return list[list.length - hops] ?? null;
}

export async function clientIp(env: Record<string, string | undefined> = process.env): Promise<string | null> {
  return ipFromForwarded((await headers()).get("x-forwarded-for"), Number(env.TRUSTED_PROXY_HOPS ?? 1));
}
