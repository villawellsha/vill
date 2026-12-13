import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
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
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
type Attempt = { failures: number; lockedUntil: number };
const store = globalThis as unknown as { __hrisAttempts?: Map<string, Attempt> };
const attempts = (store.__hrisAttempts ??= new Map<string, Attempt>());

/** Minutes left on a lock, or 0 when login is allowed. */
export function lockedMinutes(ip: string, now = Date.now()): number {
  const entry = attempts.get(ip);
  if (!entry || entry.lockedUntil <= now) return 0;
  return Math.ceil((entry.lockedUntil - now) / 60000);
}

export function recordFailure(ip: string, now = Date.now()): void {
  const entry = attempts.get(ip);
  const current = entry && entry.lockedUntil <= now && entry.lockedUntil !== 0 ? { failures: 0, lockedUntil: 0 } : (entry ?? { failures: 0, lockedUntil: 0 });
  current.failures += 1;
  if (current.failures >= MAX_FAILURES) {
    current.lockedUntil = now + LOCK_MS;
    current.failures = 0;
  }
  attempts.set(ip, current);
}

export function clearFailures(ip: string): void {
  attempts.delete(ip);
}
