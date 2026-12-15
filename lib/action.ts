import "server-only";
import { ZodError } from "zod";
import { actionAllowed, type Need } from "./access";
import { getSession } from "./auth";
import { getDb } from "./db";
import { RuleError, type Db } from "./db-core";
import type { Actor } from "./types";
import type { ActionResult } from "./utils";
import { redirect } from "next/navigation";
import { suite } from "./suite-app";
import { anyLink } from "./suite-link";

/**
 * Wraps a server action. The actor always comes from a signed cookie (the
 * app's own session or the suite session). An owner-only action answers a
 * staff session with a refusal before touching anything, and a "full-owner"
 * action refuses the suite Manager too (the rule modules refuse again underneath). Validation and
 * business-rule problems become a message for the form; anything unexpected
 * is logged without its details.
 */
export async function act<T = undefined>(
  need: Need,
  fn: (ctx: { db: Db; actor: Actor }) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  const actor = await getSession();
  if (!actor) redirect("/login");
  if (!actionAllowed(need, actor)) {
    return {
      ok: false,
      message: actor.role === "owner" ? "Only the owner can do this. A manager login cannot." : "Only the owner can do this. Ask the owner, or log in with the owner password.",
    };
  }
  try {
    const result = await fn({ db: await getDb(), actor });
    // Anything the action queued for a neighbour is delivered after the response (SPEC-07 4.2).
    if (anyLink()) suite.drainLater();
    return result;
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
