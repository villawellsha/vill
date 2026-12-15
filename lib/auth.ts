import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { adminRole, homeFor, roleMay, type AdminRole, type Area } from "./roles";
import { hasValidSession, SESSION_COOKIE } from "./session";
import { shopRuntime } from "./suite-core";
import { SUITE_SESSION_COOKIE, verifySessionValue } from "./suite/session";

/** Timing-safe: both sides are hashed to the same length first. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export type Viewer = {
  role: AdminRole;
  /** The name chosen at the suite launcher; null for the shop's own password login. */
  name: string | null;
  /** How the person signed in. */
  via: "own" | "suite";
};

/**
 * Who is asking (SPEC-07 section 5): the shop's own admin session is the
 * Owner; otherwise the suite session decides, and Staff has no role here.
 */
export async function currentViewer(): Promise<Viewer | null> {
  const store = await cookies();
  if (await hasValidSession(store.get(SESSION_COOKIE)?.value)) return { role: "owner", name: null, via: "own" };
  const session = await verifySessionValue(shopRuntime(), store.get(SUITE_SESSION_COOKIE)?.value);
  const role = adminRole(false, session?.role ?? null);
  return role && session ? { role, name: session.name, via: "suite" } : null;
}

export async function isLoggedIn(): Promise<boolean> {
  return (await currentViewer()) !== null;
}

/**
 * Every admin page calls this itself, as well as middleware. Nobody (and
 * Staff) goes to the login page; a Manager outside the order screens goes to the orders list.
 */
export async function requireArea(area: Area): Promise<Viewer> {
  const viewer = await currentViewer();
  if (!viewer) redirect("/admin/login");
  if (!roleMay(viewer.role, area)) redirect(homeFor(viewer.role));
  return viewer;
}

/** Owner-only pages. */
export const requireSession = (): Promise<Viewer> => requireArea("owner");
