import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { homeFor, mayDo, type Permission, type Role } from "./access";
import { hasValidSession, SESSION_COOKIE } from "./session";
import { readSuiteConfig } from "./suite/config";
import { SUITE_SESSION_COOKIE, verifySessionValue } from "./suite/session";

/** Timing-safe: both sides are hashed to the same length first. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Who is using the staff console. `via` says which login let them in. */
export type User = { role: Role; name: string; via: "own" | "suite" };

/**
 * The signed-in person, or null. The app's own password login is the Owner;
 * otherwise the suite session set through the launcher decides (SPEC-07 section 5).
 */
export async function currentUser(): Promise<User | null> {
  const store = await cookies();
  if (await hasValidSession(store.get(SESSION_COOKIE)?.value)) return { role: "owner", name: "Owner", via: "own" };
  const session = await verifySessionValue({ config: readSuiteConfig("book") }, store.get(SUITE_SESSION_COOKIE)?.value);
  return session ? { role: session.role, name: session.name, via: "suite" } : null;
}

export async function isLoggedIn(): Promise<boolean> {
  return (await currentUser()) !== null;
}

/** Any signed-in person; everyone else goes to the login page. */
export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/admin/login");
  return user;
}

/**
 * Every admin page calls this itself, as well as middleware: a person whose
 * role may not see the page is sent to their own home page.
 */
export async function requireAccess(permission: Permission): Promise<User> {
  const user = await requireUser();
  if (!mayDo(user.role, permission)) redirect(homeFor(user.role));
  return user;
}
