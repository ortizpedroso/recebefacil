import { redirectTo } from "@/lib/redirect";

// Sem isto o cookie da demonstração vale por 24 horas e o endereço do site continua abrindo o painel de exemplo.
export function GET() {
  const response = redirectTo("/");
  response.cookies.delete("rf_demo");
  return response;
}
