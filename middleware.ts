import { NextResponse, type NextRequest } from "next/server";
import { homeFor, mayOpen, type Role } from "@/lib/access";
import { hasValidSession, SESSION_COOKIE } from "@/lib/session";
import { readSuiteConfig } from "@/lib/suite/config";
import { sessionFromRequest } from "@/lib/suite/session";

// Protects every /admin route (except the login page) and /integration.
// A person is signed in by the app's own password cookie (the Owner) or by
// the suite session set through the launcher (SPEC-07 section 5); the role
// then decides which pages open. Admin pages and every server action check
// again themselves. /api/suite/ is not matched here: those routes are
// protected by the request signature instead.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  let response = NextResponse.next();
  if (pathname.startsWith("/admin") || pathname.startsWith("/integration")) {
    let role: Role | null = (await hasValidSession(request.cookies.get(SESSION_COOKIE)?.value)) ? "owner" : null;
    if (!role) role = (await sessionFromRequest(request, { config: readSuiteConfig("book") }))?.role ?? null;
    if (pathname === "/admin/login") {
      if (role && request.method === "GET") response = NextResponse.redirect(new URL(homeFor(role), request.url));
    } else if (!role) {
      response = NextResponse.redirect(new URL("/admin/login", request.url));
    } else if (!mayOpen(role, pathname)) {
      response = NextResponse.redirect(new URL(homeFor(role), request.url));
    }
    response.headers.set("Cache-Control", "no-store");
  }
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

export const config = { matcher: ["/admin", "/admin/:path*", "/booking/:path*", "/integration", "/integration/:path*"] };
