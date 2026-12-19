import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { decideAccess, type Viewer } from "./access";
import { isHrRole, isRole } from "./roles";

export type SessionViewer = Viewer & {
  id: string;
  email: string | null;
  fullName: string;
  mobile: string;
};

/**
 * The signed-in person and their profile, or null. Asked once per request.
 * `getUser()` checks the session with the Auth server; the cookie alone is
 * never trusted.
 */
export const getViewer = cache(async (): Promise<SessionViewer | null> => {
  // Read the request first, so this is always answered per request and can
  // never be prerendered into a page at build time.
  await cookies();
  if (!supabaseConfigured()) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const user = data.user;

  const readProfile = () =>
    supabase.from("profiles").select("id, email, full_name, mobile, role, hr_role").eq("id", user.id).maybeSingle();

  let { data: profile } = await readProfile();
  if (!profile) {
    // The sign-up trigger never blocks sign-up; if it did not write the row, make it now.
    await supabase.rpc("ensure_profile");
    ({ data: profile } = await readProfile());
  }

  return {
    id: user.id,
    email: profile?.email ?? user.email ?? null,
    fullName: profile?.full_name ?? "",
    mobile: profile?.mobile ?? "",
    // With no readable profile, the least any login can be.
    role: isRole(profile?.role) ? profile.role : "tenant",
    hrRole: isHrRole(profile?.hr_role) ? profile.hr_role : "none",
  };
});

/**
 * For layouts, pages and Server Actions of a protected area. `pathname` is
 * the address being guarded, for example "/admin/users".
 */
export async function requireAccess(pathname: string): Promise<SessionViewer> {
  const viewer = await getViewer();
  const decision = decideAccess(pathname, viewer);
  if (decision === "sign-in" || !viewer) {
    redirect(`/sign-in?next=${encodeURIComponent(pathname)}`);
  }
  if (decision === "forbidden") {
    redirect("/no-access");
  }
  return viewer;
}
