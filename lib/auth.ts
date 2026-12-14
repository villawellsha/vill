import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, sessionRole, type AuthConfig, type Role } from "./session";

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

export async function currentRole(): Promise<Role | null> {
  return sessionRole((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Every page calls this itself, as well as middleware. */
export async function requireSession(): Promise<Role> {
  const role = await currentRole();
  if (!role) redirect("/login");
  return role;
}

/** Owner-only pages: a viewer is sent back to the dashboard. */
export async function requireOwnerPage(): Promise<void> {
  if ((await requireSession()) !== "owner") redirect("/");
}
