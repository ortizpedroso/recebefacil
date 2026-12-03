import { NextResponse } from "next/server";

export function GET(request: Request) {
  const response = NextResponse.redirect(new URL("/", request.url));
  response.cookies.set("rf_demo", "1", { path: "/", sameSite: "lax", httpOnly: true, maxAge: 60 * 60 * 24 });
  return response;
}
