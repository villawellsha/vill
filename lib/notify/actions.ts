"use server";

import { refresh } from "next/cache";
import { requireAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/** Mark one of the caller's own notifications read. The policy refuses anyone else's. */
export async function markReadAction(formData: FormData): Promise<void> {
  const viewer = await requireAccess("/notifications");
  const id = formData.get("id");
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", viewer.id)
    .is("read_at", null);
  refresh();
}

export async function markAllReadAction(): Promise<void> {
  const viewer = await requireAccess("/notifications");
  const supabase = await createClient();
  await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("user_id", viewer.id)
    .is("read_at", null);
  refresh();
}
