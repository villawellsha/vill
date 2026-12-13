import { NextResponse, type NextRequest } from "next/server";
import { hasValidSession, SESSION_COOKIE } from "@/lib/session";

// Protects every route except /login. Pages, server actions and the CSV
// download also check the cookie themselves.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const loggedIn = await hasValidSession(request.cookies.get(SESSION_COOKIE)?.value);

  let response: NextResponse;
  if (pathname === "/login") {
    response = NextResponse.next();
  } else if (!loggedIn) {
    response = NextResponse.redirect(new URL("/login", request.url));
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
