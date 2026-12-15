import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, sessionRole, type AuthConfig, type Role } from "./session";
import { effectiveRole, NO_ACCESS } from "./suite-access";
import { readSuiteConfig } from "./suite/config";
import { SUITE_SESSION_COOKIE, verifySessionValue, type SuiteSession } from "./suite/session";

/** Timing-safe: both sides are hashed to the same length first. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Owner first, then viewer. Both comparisons always run. */
export function roleForPassword(given: string, config: Extract<AuthConfig, { ready: true }>): Role | null {
  const owner = passwordMatches(given, config.admin);
  const viewer = config.viewer !== null && passwordMatches(given, config.viewer);
  return owner ? "owner" : viewer ? "viewer" : null;
}

/** The suite session of this request (SPEC-07), or null: absent, expired, wrong signature or unknown role. */
export async function currentSuiteSession(): Promise<SuiteSession | null> {
  return verifySessionValue({ config: readSuiteConfig("kpi") }, (await cookies()).get(SUITE_SESSION_COOKIE)?.value);
}

/**
 * The app's own session, or else the suite session mapped to a role here
 * (Owner = owner, Manager = viewer, Staff = none). Pages and every server
 * action go through this.
 */
export async function currentRole(): Promise<Role | null> {
  const own = await sessionRole((await cookies()).get(SESSION_COOKIE)?.value);
  if (own) return own;
  return effectiveRole(null, (await currentSuiteSession())?.role ?? null);
}

/** Every page calls this itself, as well as middleware. */
export async function requireSession(): Promise<Role> {
  const role = await currentRole();
  // A suite role with no access here goes back to the launcher; anyone else to the login.
  if (!role) redirect((await currentSuiteSession()) ? NO_ACCESS : "/login");
  return role;
}

/** Owner-only pages: a viewer is sent back to the dashboard. */
export async function requireOwnerPage(): Promise<void> {
  if ((await requireSession()) !== "owner") redirect("/");
}
