// Who may use the HR system. Two ways in, checked the same way by middleware,
// by every page, by every server action and by the CSV download:
//
//   1. the app's own admin password (its own session cookie), as before;
//   2. the suite session set by /api/suite/enter, and then only the Owner role
//      (SPEC-07 section 5: Manager and Staff have no access to HR).
//
// Web Crypto and plain values only: this file runs in middleware, so it must
// never import the database or anything from Next's server-only helpers.
import { hasValidSession, SESSION_COOKIE } from "./session";
import { readSuiteConfig } from "./suite/config";
import type { EnterOptions } from "./suite/routes";
import { launcherUrl, SUITE_SESSION_COOKIE, verifySessionValue, type SuiteRole } from "./suite/session";

export const ACCESS_COOKIES = { own: SESSION_COOKIE, suite: SUITE_SESSION_COOKIE } as const;

/** The one place that says which suite roles may open HR: salaries and government numbers are Owner only. */
export function roleMayEnter(role: SuiteRole): boolean {
  return role === "owner";
}

export type Access =
  | { allowed: true; via: "password" | "suite"; name: string | null }
  /** `role`: signed in to the suite as Manager or Staff. `launcher` is where to send them, when there is one. */
  | { allowed: false; reason: "signed-out" | "role"; launcher: string | null };

export async function checkAccess(cookies: { own: string | undefined; suite: string | undefined }): Promise<Access> {
  // The admin password is the fallback for when the launcher is down, so it is looked at first.
  if (await hasValidSession(cookies.own)) return { allowed: true, via: "password", name: null };
  const rt = { config: readSuiteConfig("hr") };
  // Null for anything wrong: bad signature, expired, unknown role, or no usable SUITE_SESSION_SECRET.
  const session = await verifySessionValue(rt, cookies.suite);
  if (!session) return { allowed: false, reason: "signed-out", launcher: null };
  if (!roleMayEnter(session.role)) return { allowed: false, reason: "role", launcher: launcherUrl(rt, "no-access") };
  return { allowed: true, via: "suite", name: session.name };
}

/** Where someone who may not be here goes: back to the launcher for a wrong role, otherwise this app's login. */
export function refusalTarget(access: Extract<Access, { allowed: false }>): string {
  return access.reason === "role" && access.launcher ? access.launcher : "/login";
}

/** For GET /api/suite/enter: no cookie is set for a role that may not enter. */
export const ENTER_OPTIONS: EnterOptions = { home: "/dashboard", loginPath: "/login", allowRole: roleMayEnter };

/** The launcher's address for the "All apps" link, or null when SUITE_URL_KPI is unset. */
export function launcherLink(): string | null {
  return launcherUrl({ config: readSuiteConfig("hr") });
}
