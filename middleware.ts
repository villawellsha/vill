import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, sessionRole } from "@/lib/session";
import { accessDecision, isOpenPath } from "@/lib/suite-access";
import { readSuiteConfig } from "@/lib/suite/config";
import { sessionFromRequest } from "@/lib/suite/session";

// Protects every route except /login, the launcher (/suite, which has its own
// sign-in) and the signed endpoints under /api/suite/. A person is let in by
// the app's own session or by the suite session (Owner = owner, Manager =
// viewer, Staff = back to the launcher), and a viewer stays on the dashboard
// and the review. Pages and server actions also check both themselves.
export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  let decision: ReturnType<typeof accessDecision> = "next";
  if (!isOpenPath(pathname)) {
    const own = await sessionRole(request.cookies.get(SESSION_COOKIE)?.value);
    const suite = own ? null : await sessionFromRequest(request, { config: readSuiteConfig("kpi") });
    decision = accessDecision({ own, suite: suite?.role ?? null }, pathname);
  }
  const response = decision === "next" ? NextResponse.next() : NextResponse.redirect(new URL(decision.redirect, request.url));
  response.headers.set("X-Robots-Tag", "noindex");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
