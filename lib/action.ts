import "server-only";
import { ZodError } from "zod";
import { getSession } from "./auth";
import { getDb } from "./db";
import { RuleError, type Db } from "./db-core";
import type { Actor } from "./types";
import type { ActionResult } from "./utils";
import { redirect } from "next/navigation";

/**
 * Wraps a server action. The actor always comes from the signed cookie. An
 * owner-only action answers a staff session with a refusal before touching
 * anything (the rule modules refuse again underneath). Validation and
 * business-rule problems become a message for the form; anything unexpected
 * is logged without its details.
 */
export async function act<T = undefined>(
  need: "any" | "owner",
  fn: (ctx: { db: Db; actor: Actor }) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  const actor = await getSession();
  if (!actor) redirect("/login");
  if (need === "owner" && actor.role !== "owner") {
    return { ok: false, message: "Only the owner can do this. Ask the owner, or log in with the owner password." };
  }
  try {
    return await fn({ db: await getDb(), actor });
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
