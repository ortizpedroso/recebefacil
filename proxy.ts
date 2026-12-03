import { NextResponse, type NextRequest } from "next/server";

// Quem chega em "/" sem conta vê a página de venda, no próprio endereço "/". Quem pediu a demonstração (cookie rf_demo) ou já
// entrou (rf_session) vê o painel.
export function proxy(request: NextRequest) {
  if (request.cookies.has("rf_session") || request.cookies.has("rf_demo")) return NextResponse.next();
  return NextResponse.rewrite(new URL("/conheca", request.url));
}

export const config = { matcher: "/" };
