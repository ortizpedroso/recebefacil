import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth";

export function GET(request: Request) {
  const expired = new URL(request.url).searchParams.has("expirou");
  const response = NextResponse.redirect(new URL(expired ? "/entrar?expirou=1" : "/entrar", request.url));
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
