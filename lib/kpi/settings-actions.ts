"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { signedIn, type Guarded } from "@/lib/auth/guards";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { KPI_KEYS, KPIS } from "./definitions";
import { parseTargetValue } from "./targets";

/**
 * KPI settings and chart notes (rules 78 to 80). Each write is one database
 * function that checks the caller is the admin and writes the audit log;
 * these actions read the form and call it.
 */
async function admin(): Promise<Guarded> {
  const who = await signedIn();
  if (who.ok && who.viewer.role !== "admin") return { ok: false, message: "Only the admin changes KPI settings." };
  return who;
}

export async function setKpiAlertLevelAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const key = form.choice("kpi_key", KPI_KEYS, "Choose a KPI.");
  const below = key ? parseTargetValue(form.text("below", { max: 30 }), KPIS[key].unit) : { ok: true as const, value: null };
  const above = key ? parseTargetValue(form.text("above", { max: 30 }), KPIS[key].unit) : { ok: true as const, value: null };
  if (!below.ok) form.errors.below = below.message;
  if (!above.ok) form.errors.above = above.message;
  if (!form.ok || !key || !below.ok || !above.ok) return form.failed();
  const who = await admin();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("set_kpi_alert_level", { p_key: key, p_below: below.value, p_above: above.value });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: below.value === null && above.value === null ? "Saved. This KPI has no alert level now." : "Saved. The change is in the audit log." };
}

export async function setWeeklySummaryAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const on = formData.get("on") === "true";
  const who = await admin();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("set_kpi_weekly_summary", { p_on: on });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: on ? "The weekly summary is on." : "The weekly summary is off." };
}

export async function addChartAnnotationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const noteDate = form.date("note_date", { required: "Enter the date of the note." });
  const note = form.text("note", { required: "Write the note.", max: 200 });
  if (note !== "" && note.length < 3) form.errors.note = "Write at least 3 characters.";
  const propertyId = form.id("property_id");
  if (!form.ok || !noteDate) return form.failed();
  const who = await admin();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("add_chart_annotation", { p_note_date: noteDate, p_note: note, p_property_id: propertyId });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Pinned. It shows on every chart that covers that date." };
}

export async function removeChartAnnotationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("annotation_id", { required: "The note is missing. Reload the page." });
  if (!form.ok || !id) return { ok: false, message: "The note is missing. Reload the page." };
  const who = await admin();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("remove_chart_annotation", { p_annotation_id: id });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: "Removed." };
}
