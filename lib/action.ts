import "server-only";
import { ZodError } from "zod";
import { requireSession } from "./auth";
import { DbError, RuleError } from "./db-core";
import type { ActionResult } from "./utils";

/**
 * Wraps a server action: checks the session, then turns validation and
 * business-rule problems into a message for the form. Anything unexpected is
 * logged without its details and reported as a generic failure.
 */
export async function guarded(fn: () => ActionResult | Promise<ActionResult>): Promise<ActionResult> {
  await requireSession();
  try {
    return await fn();
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, message: error.message };
    if (error instanceof ZodError) return { ok: false, message: error.issues.map((i) => i.message).join(" ") };
    // Redirects and not-found are control flow in Next.js: let them through.
    if (error && typeof error === "object" && "digest" in error) throw error;
    // A DbError message is only an error code; nothing else is safe to print.
    console.error(`Server action failed: ${error instanceof DbError ? error.message : error instanceof Error ? error.name : "unknown error"}`);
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
