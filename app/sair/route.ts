import { SESSION_COOKIE } from "@/lib/auth";
import { redirectTo } from "@/lib/redirect";

export function GET(request: Request) {
  const expired = new URL(request.url).searchParams.has("expirou");
  const response = redirectTo(expired ? "/entrar?expirou=1" : "/entrar");
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
