"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { signedIn } from "@/lib/auth/guards";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { KPI_KEYS, KPIS } from "./definitions";
import { parseTargetValue } from "./targets";

/**
 * Rules 76 and 78: the admin sets a target. The database function checks the
 * role, always adds a new row and writes the audit log; this reads the form.
 */
export async function setKpiTargetAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const key = form.choice("kpi_key", KPI_KEYS, "Choose a KPI.");
  const propertyId = form.id("property_id");
  const month = form.date("effective_month", { required: "Choose a day in the month the target starts." });
  const typed = form.text("value", { max: 30 });
  const note = form.text("note", { max: 300 });
  const value = key ? parseTargetValue(typed, KPIS[key].unit) : { ok: true as const, value: null };
  if (!value.ok) form.errors.value = value.message;
  if (!form.ok || !key || !month || !value.ok) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  if (who.viewer.role !== "admin") return { ok: false, message: "Only the admin sets KPI targets.", values: form.values };
  const { error } = await who.supabase.rpc("set_kpi_target", { p_key: key, p_property_id: propertyId, p_effective_month: month, p_value: value.value, p_note: note });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: value.value === null ? "Saved. There is no target from that month on." : "Saved. The earlier target stays in the list." };
}
