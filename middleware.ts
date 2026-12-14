import { NextResponse, type NextRequest } from "next/server";
import { hasValidSession, SESSION_COOKIE } from "@/lib/session";

// Protects every /admin route except the login page. Admin pages, server
// actions and route handlers also check the cookie themselves.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  let response = NextResponse.next();
  if (pathname.startsWith("/admin")) {
    const loggedIn = await hasValidSession(request.cookies.get(SESSION_COOKIE)?.value);
    if (pathname === "/admin/login") {
      if (loggedIn && request.method === "GET") response = NextResponse.redirect(new URL("/admin", request.url));
    } else if (!loggedIn) {
      response = NextResponse.redirect(new URL("/admin/login", request.url));
    }
    response.headers.set("Cache-Control", "no-store");
  }
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

export const config = { matcher: ["/admin", "/admin/:path*", "/booking/:path*"] };
