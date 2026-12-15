import { NextResponse, type NextRequest } from "next/server";
import { landingPath, mayOpen, resolveActor, SESSION_COOKIE } from "@/lib/session";
import { SUITE_SESSION_COOKIE } from "@/lib/suite/session";

// Protects every route except /login, and keeps each role to its own pages.
// Accepts the app's own session or the suite session (SPEC-07 section 5).
// Pages, server actions and CSV routes check the cookies themselves as well.
// /api/suite/ is not behind the login: each route there checks a signature
// (or, for /api/suite/enter, a single-use token) and returns nothing without one.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  let response: NextResponse;
  if (pathname.startsWith("/api/suite/")) {
    response = NextResponse.next();
  } else {
    const actor = await resolveActor(request.cookies.get(SESSION_COOKIE)?.value, request.cookies.get(SUITE_SESSION_COOKIE)?.value);
    if (pathname === "/login") {
      response = NextResponse.next();
    } else if (!actor) {
      response = NextResponse.redirect(new URL("/login", request.url));
    } else if (!mayOpen(actor, pathname)) {
      response = NextResponse.redirect(new URL(landingPath(actor), request.url));
    } else {
      response = NextResponse.next();
    }
  }
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
