import { NextResponse, type NextRequest } from "next/server";
import { routeDecision, SESSION_COOKIE, sessionRole } from "@/lib/session";

// Protects every route except /login and keeps a viewer on the dashboard and
// the review. Pages and server actions also check the cookie and role themselves.
export async function middleware(request: NextRequest) {
  const role = await sessionRole(request.cookies.get(SESSION_COOKIE)?.value);
  const decision = routeDecision(role, request.nextUrl.pathname);
  const response = decision === "next" ? NextResponse.next() : NextResponse.redirect(new URL(decision.redirect, request.url));
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
