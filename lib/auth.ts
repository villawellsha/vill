import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readSession, SESSION_COOKIE } from "./session";
import type { Actor } from "./types";

/** Timing-safe: both sides are hashed to the same length first. */
export function passwordMatches(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The role and name from the signed cookie. Never from a form. */
export async function getSession(): Promise<Actor | null> {
  return readSession((await cookies()).get(SESSION_COOKIE)?.value);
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
