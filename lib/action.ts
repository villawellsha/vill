import "server-only";
import { ZodError } from "zod";
import { requireSession } from "./auth";
import { RuleError } from "./errors";
import type { ActionResult } from "./utils";

/**
 * Wraps an admin server action: checks the session cookie first, then turns
 * validation and rule problems into a message for the form. Anything
 * unexpected is logged by its error name only (never guest details).
 */
export async function guarded<T extends ActionResult>(fn: () => T | Promise<T>): Promise<T | ActionResult> {
  await requireSession();
  try {
    return await fn();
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
