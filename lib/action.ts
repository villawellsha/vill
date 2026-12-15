import "server-only";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { currentViewer } from "./auth";
import { RuleError } from "./db-core";
import { roleMay, type Area } from "./roles";
import type { ActionResult } from "./utils";

/**
 * Wraps an admin server action: checks who is asking and that their role may
 * use this action (SPEC-07 section 5: hiding a link is not enough), then turns
 * validation and business-rule problems into a message for the form. Anything
 * unexpected is logged without its details and reported as a generic failure.
 *
 * `area` is "owner" unless the action belongs to the order screens.
 */
export async function guarded<T extends ActionResult>(fn: () => T | Promise<T>, area: Area = "owner"): Promise<T | ActionResult> {
  const viewer = await currentViewer();
  if (!viewer) redirect("/admin/login");
  if (!roleMay(viewer.role, area)) return { ok: false, message: "Only the Owner can do that. Nothing was changed." };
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
