import "server-only";
import { ZodError } from "zod";
import { mayDo, NOT_ALLOWED, type Permission } from "./access";
import { requireUser, type User } from "./auth";
import { suite } from "./suite-app";
import { RuleError } from "./errors";
import type { ActionResult } from "./utils";

/**
 * Wraps an admin server action: checks who is signed in and what their role
 * may do first (SPEC-07 section 5), then turns validation and rule problems
 * into a message for the form. Anything unexpected is logged by its error
 * name only (never guest details).
 *
 * `permission` is "manage" (Owner and Manager) unless the action is for the
 * Owner alone. Staff are refused by every action.
 */
export async function guarded<T extends ActionResult>(fn: (user: User) => T | Promise<T>, permission: Permission = "manage"): Promise<T | ActionResult> {
  const user = await requireUser();
  if (!mayDo(user.role, permission)) return { ok: false, message: NOT_ALLOWED };
  try {
    const result = await fn(user);
    // Anything the action queued for a neighbour is sent after the response.
    suite.drainLater();
    return result;
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, message: error.message };
    if (error instanceof ZodError) return { ok: false, message: error.issues.map((i) => i.message).join(" ") };
    // Redirects and not-found are control flow in Next.js: let them through.
    if (error && typeof error === "object" && "digest" in error) throw error;
    console.error(`Admin action failed: ${error instanceof Error ? error.name : "unknown error"}`);
    return { ok: false, message: "Something went wrong on the server. Nothing was changed; please try again." };
  }
}

/** A trimmed string for every named field, "" when missing. */
export function fields<K extends string>(data: FormData, keys: readonly K[]): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const key of keys) {
    const value = data.get(key);
    out[key] = typeof value === "string" ? value.trim() : "";
  }
  return out;
}

/** "1,500" or "₱1500" as whole pesos; NaN when it is not a whole number. */
export function wholeNumber(value: string): number {
  const cleaned = value.replace(/[₱,\s]/g, "");
  return /^\d+$/.test(cleaned) ? Number(cleaned) : Number.NaN;
}
