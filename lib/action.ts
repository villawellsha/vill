import "server-only";
import { ZodError } from "zod";
import { currentRole } from "./auth";
import { RuleError } from "./db-core";

export type Failure = { ok: false; message: string };

export const VIEWER_REJECTED = "Only the owner can change data. You are signed in as a viewer.";
export const NOT_SIGNED_IN = "You are not signed in. Log in again.";

/**
 * Wraps every server action that changes data. It checks the session cookie and
 * the role itself (middleware is not trusted to have done so): no session and
 * viewer sessions are rejected before `fn` runs. Validation and business-rule
 * problems become a message for the form; anything unexpected is logged without
 * its details and reported as a generic failure.
 */
export async function ownerAction<T extends { ok: boolean; message: string }>(fn: () => Promise<T>): Promise<T | Failure> {
  const role = await currentRole();
  if (!role) return { ok: false, message: NOT_SIGNED_IN };
  if (role !== "owner") return { ok: false, message: VIEWER_REJECTED };
  try {
    return await fn();
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, message: error.message };
    if (error instanceof ZodError) return { ok: false, message: error.issues.map((i) => i.message).join(" ") };
    // Redirects and not-found are control flow in Next.js: let them through.
    if (error && typeof error === "object" && "digest" in error) throw error;
    console.error(`Server action failed: ${error instanceof Error ? error.name : "unknown error"}`);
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
