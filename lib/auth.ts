import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "./db";
import * as lockout from "./lockout";
import { hasValidSession, SESSION_COOKIE } from "./session";

/** Timing-safe: both sides are hashed to the same length first. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function isLoggedIn(): Promise<boolean> {
  return hasValidSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Every page, server action and download calls this itself, as well as middleware. */
export async function requireSession(): Promise<void> {
  if (!(await isLoggedIn())) redirect("/login");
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
