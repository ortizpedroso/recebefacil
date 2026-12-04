// Endereço do site que vai para fora (e-mail, Asaas). Sai só da configuração do servidor: o cabeçalho Host vem de quem
// pede e poderia mandar o cliente para outro site.
export function trustedOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const configured = env.APP_ORIGIN || env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/+$/, "");
  return env.NODE_ENV === "production" ? null : "http://localhost:3000";
}
