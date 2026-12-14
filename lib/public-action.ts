import "server-only";
import { RuleError, SlotTakenError } from "./errors";

export type PublicResult = { ok: boolean; message: string; slotTaken?: boolean };

/**
 * Wraps a guest-facing server action: rule problems become a message for the
 * form. Anything unexpected is logged by its error name only, never with the
 * guest's details, token or reference.
 */
export async function publicAction(fn: () => Promise<PublicResult>): Promise<PublicResult> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof SlotTakenError) return { ok: false, message: error.message, slotTaken: true };
    if (error instanceof RuleError) return { ok: false, message: error.message };
    // Redirects and not-found are control flow in Next.js: let them through.
    if (error && typeof error === "object" && "digest" in error) throw error;
    console.error(`Guest action failed: ${error instanceof Error ? error.name : "unknown error"}`);
    return { ok: false, message: "Something went wrong on our side and nothing was saved. Please try again, or call us." };
  }
}
