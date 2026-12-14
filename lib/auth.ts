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

/** Every admin page, server action and route handler calls this itself, as well as middleware. */
export async function requireSession(): Promise<void> {
  if (!(await isLoggedIn())) redirect("/admin/login");
}
