import { NextResponse, type NextRequest } from "next/server";
import { hasValidSession, SESSION_COOKIE } from "@/lib/session";

// Protects every /admin route except the login page. Admin pages and server
// actions also check the cookie themselves.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const loggedIn = await hasValidSession(request.cookies.get(SESSION_COOKIE)?.value);
  const isLogin = pathname === "/admin/login";

  let response: NextResponse;
  if (!loggedIn && !isLogin) response = NextResponse.redirect(new URL("/admin/login", request.url));
  else if (loggedIn && isLogin && request.method === "GET") response = NextResponse.redirect(new URL("/admin", request.url));
  else response = NextResponse.next();
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
