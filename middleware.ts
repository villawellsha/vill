import { NextResponse, type NextRequest } from "next/server";
import { adminRole, areaOf, homeFor, roleMay } from "@/lib/roles";
import { hasValidSession, SESSION_COOKIE } from "@/lib/session";
import { readSuiteConfig } from "@/lib/suite/config";
import { launcherUrl, sessionFromRequest } from "@/lib/suite/session";

// Protects every /admin route except the login page. Accepts the shop's own
// admin session (the Owner) or the suite session (SPEC-07 section 5: Owner
// everything, Manager orders only, Staff no access). Admin pages and server
// actions also check for themselves. /api/suite/ is outside the matcher: those
// routes are protected by the request signature instead.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isLogin = pathname === "/admin/login";
  const rt = { config: readSuiteConfig("shop") };
  const own = await hasValidSession(request.cookies.get(SESSION_COOKIE)?.value);
  const suiteSession = own ? null : await sessionFromRequest(request, rt);
  const role = adminRole(own, suiteSession?.role ?? null);
  const to = (path: string) => NextResponse.redirect(new URL(path, request.url));

  let response: NextResponse;
  if (isLogin) {
    response = role && request.method === "GET" ? to(homeFor(role)) : NextResponse.next();
  } else if (!role) {
    // A suite role with no access here (Staff) goes back to the launcher; everyone else to the login page.
    const launcher = suiteSession ? launcherUrl(rt, "no-access") : null;
    response = launcher ? NextResponse.redirect(launcher) : to("/admin/login");
  } else if (!roleMay(role, areaOf(pathname))) {
    // A Manager outside the order screens. A form post is refused outright, never redirected onwards.
    response = request.method === "GET" || request.method === "HEAD" ? to(homeFor(role)) : new NextResponse("Only the Owner can do that.", { status: 403 });
  } else {
    response = NextResponse.next();
  }
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
