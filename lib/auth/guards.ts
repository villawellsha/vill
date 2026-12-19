import "server-only";

import { supabaseConfigured } from "@/lib/env";
import { createClient, type ServerSupabase } from "@/lib/supabase/server";
import { getViewer, type SessionViewer } from "./session";

/**
 * For Server Actions. Each action runs as the signed-in person, so Row Level
 * Security and the rule functions are what allow or refuse it; the check
 * here only gives a plain message sooner.
 */
export type Guarded = { ok: true; supabase: ServerSupabase; viewer: SessionViewer } | { ok: false; message: string };

export async function signedIn(): Promise<Guarded> {
  if (!supabaseConfigured()) return { ok: false, message: "The database is not set up on this site yet. Nothing was saved." };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: "Your session has ended. Sign in again." };
  return { ok: true, supabase: await createClient(), viewer };
}

/** Office staff: role staff or admin. */
export async function officeStaff(): Promise<Guarded> {
  const who = await signedIn();
  if (!who.ok) return who;
  if (who.viewer.role !== "staff" && who.viewer.role !== "admin") return { ok: false, message: "Your role does not allow this." };
  return who;
}

/**
 * A person who holds the given hr_role. The admin holds every one (SPEC §4).
 * An hr_role is independent of `role`: an HR officer need not be office staff.
 */
export async function hrRole(needed: "hr" | "payroll" | "supervisor"): Promise<Guarded> {
  const who = await signedIn();
  if (!who.ok) return who;
  if (who.viewer.role !== "admin" && who.viewer.hrRole !== needed) return { ok: false, message: "Your role does not allow this." };
  return who;
}
