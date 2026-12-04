import { redirectTo } from "@/lib/redirect";

export function GET() {
  const response = redirectTo("/");
  response.cookies.set("rf_demo", "1", { path: "/", sameSite: "lax", httpOnly: true, maxAge: 60 * 60 * 24 });
  return response;
}
