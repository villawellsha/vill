import { routeDecision, type Role } from "./session";
import type { SuiteConfig } from "./suite/config";
import type { SuiteRole } from "./suite/session";

// SPEC-07 section 5: what each suite role may do here and which apps its
// launcher shows. No database and no Node APIs, so middleware can use it.

/** Owner = Owner, Manager = Viewer, Staff = no access to the dashboard. */
export function kpiRoleFor(role: SuiteRole): Role | null {
  return role === "owner" ? "owner" : role === "manager" ? "viewer" : null;
}

/** The app's own session wins; otherwise the suite session, mapped by the table above. */
export function effectiveRole(own: Role | null, suite: SuiteRole | null): Role | null {
  return own ?? (suite ? kpiRoleFor(suite) : null);
}

export const LAUNCHER_PATH = "/suite";
export const NO_ACCESS = `${LAUNCHER_PATH}?notice=no-access`;

/**
 * Paths that are not behind the login: the launcher (it has its own sign-in and
 * checks the suite session itself) and the signed endpoints under /api/suite/
 * (protected by the signature, or by the token for `enter`).
 */
export function isOpenPath(pathname: string): boolean {
  return pathname === LAUNCHER_PATH || pathname.startsWith(`${LAUNCHER_PATH}/`) || pathname.startsWith("/api/suite/");
}

/** What middleware does with a request, given both sessions. */
export function accessDecision(who: { own: Role | null; suite: SuiteRole | null }, pathname: string): { redirect: string } | "next" {
  if (isOpenPath(pathname)) return "next";
  const role = effectiveRole(who.own, who.suite);
  // Signed in to the suite with a role that has no access here: back to the
  // launcher. The app's own login page stays reachable as the fallback.
  if (!role && who.suite && pathname !== "/login") return { redirect: NO_ACCESS };
  return routeDecision(role, pathname);
}

// ── The launcher's tiles ────────────────────────────────────────────────────

export const TILE_APPS = ["book", "stock", "shop", "hr", "kpi"] as const;
export type TileApp = (typeof TILE_APPS)[number];

/** The apps each role may open (section 5 table; a role with "no access" has no tile). */
export const ROLE_APPS: Record<SuiteRole, readonly TileApp[]> = {
  owner: ["book", "stock", "shop", "hr", "kpi"],
  manager: ["book", "stock", "shop", "kpi"],
  staff: ["book", "stock"],
};

export function isTileApp(value: unknown): value is TileApp {
  return typeof value === "string" && (TILE_APPS as readonly string[]).includes(value);
}

/** The role is allowed the app, and the app has an address (the dashboard is this app and needs none). */
export function mayOpenApp(role: SuiteRole, app: TileApp, config: SuiteConfig): boolean {
  return ROLE_APPS[role].includes(app) && (app === "kpi" || config.urls[app] !== null);
}
