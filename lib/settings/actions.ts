"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { getViewer } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { SETTING_KEYS, parseSettingInput } from "./index";

/** Admin settings screen. The database function is what checks the caller is an admin. */
export async function saveSettingsAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const toStore: Record<string, string | number> = {};

  for (const key of SETTING_KEYS) {
    const raw = formData.get(key);
    if (typeof raw !== "string") continue; // a field that was not on the form is left as it is
    values[key] = raw;
    const parsed = parseSettingInput(key, raw);
    if (parsed.ok) toStore[key] = parsed.value;
    else errors[key] = parsed.message;
  }
  if (Object.keys(errors).length > 0) {
    return { ok: false, message: "Nothing was saved. Fix the marked fields and save again.", errors, values };
  }

  const viewer = await getViewer();
  if (!viewer || viewer.role !== "admin") {
    return { ok: false, message: "Only an admin can change settings.", values };
  }

  const supabase = await createClient();
  const { data: changed, error } = await supabase.rpc("set_settings", { p_values: toStore });
  if (error) {
    return { ok: false, message: "Nothing was saved. Try again.", values };
  }
  refresh();
  return {
    ok: true,
    message:
      changed === 0
        ? "Nothing to change."
        : `Saved ${changed} ${changed === 1 ? "setting" : "settings"}. Each change is in the audit log.`,
  };
}
