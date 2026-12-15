import type { Actor } from "./types";

/**
 * What a server action needs: "any" signed-in person, the "owner" level
 * (owner or suite Manager), or the "full-owner" (not the suite Manager).
 */
export type Need = "any" | "owner" | "full-owner";

export function actionAllowed(need: Need, actor: Actor | null): boolean {
  if (!actor) return false;
  if (need === "any") return true;
  if (actor.role !== "owner") return false;
  return need === "owner" || !actor.manager;
}
