import "server-only";
import { ZodError } from "zod";
import { requireSession } from "./auth";
import { RuleError } from "./db-core";
import type { ActionResult } from "./utils";

/**
 * Wraps an admin server action: checks the session cookie, then turns
 * validation and business-rule problems into a message for the form. Anything
 * unexpected is logged without its details and reported as a generic failure.
 */
export async function guarded<T extends ActionResult>(fn: () => T | Promise<T>): Promise<T | ActionResult> {
  await requireSession();
  try {
    return await fn();
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, message: error.message };
    if (error instanceof ZodError) return { ok: false, message: [...new Set(error.issues.map((i) => i.message))].join(" ") };
    // Redirects and not-found are control flow in Next.js: let them through.
    if (error && typeof error === "object" && "digest" in error) throw error;
    console.error(`Admin action failed: ${error instanceof Error ? error.name : "unknown error"}`);
    return { ok: false, message: "Something went wrong on the server. Nothing was changed; please try again." };
  }
}
