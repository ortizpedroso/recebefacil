import { NextResponse, type NextRequest } from "next/server";

// Quem não entrou nem pediu a demonstração (cookies rf_session e rf_demo) vê, no mesmo endereço, as páginas públicas: a de
// venda em "/" e os textos legais em /termos e /privacidade. Sem isto, esses endereços abririam o painel da demonstração.
const PUBLIC_VERSION: Record<string, string> = { "/": "/conheca", "/termos": "/legal/termos", "/privacidade": "/legal/privacidade" };

export function proxy(request: NextRequest) {
  if (request.cookies.has("rf_session") || request.cookies.has("rf_demo")) return NextResponse.next();
  return NextResponse.rewrite(new URL(PUBLIC_VERSION[request.nextUrl.pathname], request.url));
}

export const config = { matcher: ["/", "/termos", "/privacidade"] };
