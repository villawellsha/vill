import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./db";
import * as lockout from "./lockout";
import { ACCESS_COOKIES, checkAccess, refusalTarget, type Access } from "./access";

/** Timing-safe: both sides are hashed to the same length first. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Who is asking: the app's own admin session, or the suite session with the
 * Owner role (SPEC-07 section 5). The same check middleware makes.
 */
export async function currentAccess(): Promise<Access> {
  const store = await cookies();
  return checkAccess({ own: store.get(ACCESS_COOKIES.own)?.value, suite: store.get(ACCESS_COOKIES.suite)?.value });
}

export async function isLoggedIn(): Promise<boolean> {
  return (await currentAccess()).allowed;
}

/**
 * Every page, server action and download calls this itself, as well as
 * middleware. A suite Manager or Staff is sent back to the launcher; anyone
 * else who is not signed in goes to this app's login.
 */
export async function requireSession(): Promise<void> {
  const access = await currentAccess();
  if (!access.allowed) redirect(refusalTarget(access));
}

// ── Login lockout: five failures from one IP locks login for 15 minutes ─────
// The counter lives in the database (lib/lockout.ts), shared by every copy of the app.

/** Minutes left on a lock, or 0 when login is allowed. */
export async function lockedMinutes(ip: string): Promise<number> {
  return lockout.lockedMinutes(await getDb(), ip);
}

export async function recordFailure(ip: string): Promise<void> {
  await lockout.recordFailure(await getDb(), ip);
}

export async function clearFailures(ip: string): Promise<void> {
  await lockout.clearFailures(await getDb(), ip);
}
