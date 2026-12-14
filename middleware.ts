import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE, staffMayOpen } from "@/lib/session";

// Protects every route except /login, and keeps staff out of owner pages.
// Pages, server actions and CSV routes check the cookie themselves as well.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const actor = await readSession(request.cookies.get(SESSION_COOKIE)?.value);

  let response: NextResponse;
  if (pathname === "/login") {
    response = NextResponse.next();
  } else if (!actor) {
    response = NextResponse.redirect(new URL("/login", request.url));
  } else if (actor.role === "staff" && !staffMayOpen(pathname)) {
    response = NextResponse.redirect(new URL("/use", request.url));
  } else {
    response = NextResponse.next();
  }
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
