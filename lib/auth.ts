import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { landingPath, resolveActor, SESSION_COOKIE } from "./session";
import { SUITE_SESSION_COOKIE } from "./suite/session";
import type { Actor } from "./types";

/** Timing-safe: both sides are hashed to the same length first. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * The role and name from a signed cookie: the suite session (SPEC-07 section 5)
 * or the app's own. Never from a form.
 */
export async function getSession(): Promise<Actor | null> {
  const store = await cookies();
  return resolveActor(store.get(SESSION_COOKIE)?.value, store.get(SUITE_SESSION_COOKIE)?.value);
}

/** Every page, server action and download calls this itself, as well as middleware. */
export async function requireSession(): Promise<Actor> {
  const actor = await getSession();
  if (!actor) redirect("/login");
  return actor;
}

/** For owner-only pages: staff are sent to /use. */
export async function requireOwnerPage(): Promise<Actor> {
  const actor = await requireSession();
  if (actor.role !== "owner") redirect("/use");
  return actor;
}

/** For pages the suite Manager may not open either: the ledger check and the integration page. */
export async function requireFullOwnerPage(): Promise<Actor> {
  const actor = await requireOwnerPage();
  if (actor.manager) redirect(landingPath(actor));
  return actor;
}
