import { NextResponse } from "next/server";

// Sem isto o cookie da demonstração vale por 24 horas e o endereço do site continua abrindo o painel de exemplo.
export function GET(request: Request) {
  const response = NextResponse.redirect(new URL("/", request.url));
  response.cookies.delete("rf_demo");
  return response;
}
