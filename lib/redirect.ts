import { NextResponse } from "next/server";

// Location relativo: atrás do Caddy, request.url traz o endereço interno do container (http://0.0.0.0:3000), e o
// navegador seria mandado para lá. Com o caminho sozinho, ele fica no domínio em que já está.
export function redirectTo(path: string): NextResponse {
  return new NextResponse(null, { status: 307, headers: { Location: path } });
}
