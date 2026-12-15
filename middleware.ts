import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIES, checkAccess, refusalTarget } from "@/lib/access";

// Protects every route except /login and /api/suite/. Pages, server actions
// and the CSV download also check the session themselves.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  let response: NextResponse;
  if (pathname.startsWith("/api/suite/")) {
    // Calls from the other suite apps: each route checks the request signature
    // (or the one-time token, for /api/suite/enter) and gives nothing without it.
    response = NextResponse.next();
  } else if (pathname === "/login") {
    response = NextResponse.next();
  } else {
    const access = await checkAccess({
      own: request.cookies.get(ACCESS_COOKIES.own)?.value,
      suite: request.cookies.get(ACCESS_COOKIES.suite)?.value,
    });
    // A suite Manager or Staff goes back to the launcher; anyone else to this app's login.
    response = access.allowed ? NextResponse.next() : NextResponse.redirect(new URL(refusalTarget(access), request.url));
  }
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
