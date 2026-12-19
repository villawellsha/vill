"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { hrRole, signedIn, type Guarded } from "@/lib/auth/guards";
import { formatManilaDay } from "@/lib/dates";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { tell } from "@/lib/notify/tell";

/**
 * Shifts, schedules, holidays, attendance, corrections and overtime (build
 * step 19, rules 57 to 62). Each write is one database function that checks
 * who is calling; these actions read the form and call it. Nothing here is
 * logged, and a message to a person never carries a time or a reason.
 */

type Ready = Extract<Guarded, { ok: true }>;

// --- HR set-up -------------------------------------------------------------

export async function saveShiftAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("shift_id");
  const name = form.text("name", { required: "Give the shift a name.", max: 80 });
  const start = form.time("start_time", "Enter when the shift starts, for example 08:00.");
  const end = form.time("end_time", "Enter when the shift ends, for example 17:00.");
  const breakMinutes = form.integer("break_minutes", { required: "Enter the break in minutes, or 0.", min: 0, max: 600 });
  const active = form.choice("active", ["yes", "no"] as const, "Choose whether the shift is in use.");
  if (!form.ok || !start || !end || breakMinutes === null || !active) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("save_shift", { p_shift_id: id, p_name: name, p_start: start, p_end: end, p_break_minutes: breakMinutes, p_active: active === "yes" });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: id ? "Saved. Days already scheduled keep the times they had." : "Added." };
}

export async function saveHolidayAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const date = form.date("holiday_date", { required: "Enter the date of the holiday." });
  const name = form.text("name", { required: "Give the holiday a name.", max: 120 });
  const kind = form.choice("kind", ["regular", "special"] as const, "Choose a regular or a special day.");
  if (!form.ok || !date || !kind) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("save_holiday", { p_date: date, p_name: name, p_kind: kind });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Saved." };
}

export async function removeHolidayAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const date = form.date("holiday_date", { required: "The holiday is missing. Reload the page." });
  if (!form.ok || !date) return form.failed("The holiday is missing. Reload the page.");
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("remove_holiday", { p_date: date });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: "Removed." };
}

export async function saveHrSettingsAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const grace = form.integer("late_grace_minutes", { required: "Enter the grace time in minutes, or 0.", min: 0, max: 120 });
  const location = form.choice("record_location", ["yes", "no"] as const, "Choose whether a location is kept.");
  if (!form.ok || grace === null || !location) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data, error } = await who.supabase.rpc("set_hr_settings", { p_values: { late_grace_minutes: grace, record_location: location === "yes" } });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: data === 0 ? "Nothing changed." : "Saved. The change is in the audit log." };
}

const WEEKDAYS = ["1", "2", "3", "4", "5", "6", "7"] as const;

export async function setScheduleAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const employeeId = form.id("employee_id", { required: "Choose the employee." });
  const shiftId = form.id("shift_id", { required: "Choose the shift." });
  const from = form.date("from", { required: "Enter the first date." });
  const to = form.date("to", { required: "Enter the last date." });
  const days = WEEKDAYS.filter((day) => form.checked(`day_${day}`)).map(Number);
  if (from && to && to < from) form.errors.to = "The last date cannot be before the first.";
  if (days.length === 0) form.errors.day_1 = "Tick at least one day of the week.";
  if (!form.ok || !employeeId || !shiftId || !from || !to) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data, error } = await who.supabase.rpc("set_schedule", { p_employee_id: employeeId, p_from: from, p_to: to, p_shift_id: shiftId, p_weekdays: days.length === 7 ? null : days });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: data === 0 ? "No date in that range falls on the days you ticked. Nothing was scheduled." : `Scheduled ${data} day${data === 1 ? "" : "s"}.` };
}

export async function clearScheduleAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const employeeId = form.id("employee_id", { required: "Choose the employee." });
  const from = form.date("from", { required: "Enter the first date." });
  const to = form.date("to", { required: "Enter the last date." });
  if (from && to && to < from) form.errors.to = "The last date cannot be before the first.";
  if (!form.ok || !employeeId || !from || !to) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data, error } = await who.supabase.rpc("clear_schedule", { p_employee_id: employeeId, p_from: from, p_to: to });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: data === 0 ? "There was no schedule on those dates." : `Cleared ${data} day${data === 1 ? "" : "s"}. They are days off now.` };
}

// --- The clock (rule 59) ---------------------------------------------------

function coordinate(formData: FormData, name: string, limit: number): number | null {
  const posted = formData.get(name);
  if (typeof posted !== "string" || !/^-?\d{1,3}(\.\d{1,12})?$/.test(posted)) return null;
  const value = Number(posted);
  return Math.abs(value) <= limit ? value : null;
}

async function clock(direction: "clock_in" | "clock_out", formData: FormData): Promise<FormState> {
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  // A location is optional: the browser may refuse it, and the setting may not keep it.
  const lat = coordinate(formData, "lat", 90);
  const lng = coordinate(formData, "lng", 180);
  const located = lat !== null && lng !== null;
  const { error } = await who.supabase.rpc(direction, { p_lat: located ? lat : null, p_lng: located ? lng : null });
  if (error) return { ok: false, message: dbMessage(error, "The clock did not record that. Try again.") };
  refresh();
  return { ok: true, message: direction === "clock_in" ? "You are clocked in." : "You are clocked out." };
}

export async function clockInAction(_previous: FormState, formData: FormData): Promise<FormState> {
  return clock("clock_in", formData);
}

export async function clockOutAction(_previous: FormState, formData: FormData): Promise<FormState> {
  return clock("clock_out", formData);
}

// --- Requests (rules 60 and 62) --------------------------------------------

/** HR may file for an employee; everyone else files for themself (the database decides). */
function subject(form: ReturnType<typeof formReader>): string | null {
  return form.id("employee_id");
}

export async function requestCorrectionAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const employeeId = subject(form);
  const date = form.date("work_date", { required: "Enter the date worked." });
  const timeIn = form.time("time_in", "Enter the time in, for example 08:00.");
  const timeOut = form.time("time_out", "Enter the time out, for example 17:00.");
  const reason = form.text("reason", { required: "Say why the record is wrong.", max: 500 });
  if (reason !== "" && reason.length < 5) form.errors.reason = "Say why the record is wrong, in a few words.";
  if (!form.ok || !date || !timeIn || !timeOut) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("request_correction", { p_work_date: date, p_time_in: timeIn, p_time_out: timeOut, p_reason: reason, p_employee_id: employeeId });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Filed. The clocked times stay as they are; a supervisor or HR decides." };
}

export async function requestOvertimeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const employeeId = subject(form);
  const date = form.date("work_date", { required: "Enter the date of the overtime." });
  const hours = form.integer("hours", { min: 0, max: 16 }) ?? 0;
  const minutes = form.integer("minutes", { min: 0, max: 59 }) ?? 0;
  const reason = form.text("reason", { required: "Say what the overtime is for.", max: 500 });
  if (reason !== "" && reason.length < 5) form.errors.reason = "Say what the overtime is for, in a few words.";
  const total = hours * 60 + minutes;
  if (form.ok && (total < 1 || total > 960)) form.errors.hours = "Enter how long the overtime is, up to 16 hours.";
  if (!form.ok || !date) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("request_overtime", { p_work_date: date, p_minutes: total, p_reason: reason, p_employee_id: employeeId });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Filed. Overtime counts only once it is approved." };
}

/** Tells the employee the outcome, in the app (and by email when email is set up). Never the reason or the times. */
async function tellEmployee(who: Ready, employeeId: string, kind: string, title: string, body: string, link: string, dedupeKey: string): Promise<boolean> {
  const { data } = await who.supabase.from("employees").select("profile_id").eq("id", employeeId).maybeSingle();
  if (!data?.profile_id) return false;
  return tell({ userId: data.profile_id, kind, title, body, link, dedupeKey });
}

const NOT_TOLD = " They could not be notified from this site (no login is linked, or notifications are not set up), so tell them directly.";

type Decision = { id: string; approve: boolean; note: string };

function readDecision(formData: FormData, missing: string): { form: ReturnType<typeof formReader>; decision: Decision | null } {
  const form = formReader(formData);
  const id = form.id("request_id", { required: missing });
  const approve = form.choice("decision", ["approve", "decline"] as const, "Choose approve or decline.");
  const note = form.text("note", { max: 500 });
  if (approve === "decline" && note.length < 3) form.errors.note = "Say why it is declined.";
  return { form, decision: form.ok && id && approve ? { id, approve: approve === "approve", note } : null };
}

export async function decideCorrectionAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const { form, decision } = readDecision(formData, "The correction is missing. Reload the page.");
  if (!decision) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: row } = await who.supabase.from("attendance_corrections").select("employee_id, work_date").eq("id", decision.id).maybeSingle();
  const { error } = await who.supabase.rpc("decide_correction", { p_correction_id: decision.id, p_approve: decision.approve, p_note: decision.note });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  const outcome = decision.approve ? "approved" : "declined";
  const told = row
    ? await tellEmployee(who, row.employee_id, `hr.correction_${outcome}`, `Your attendance correction was ${outcome}`, `Your correction for ${formatManilaDay(row.work_date)} was ${outcome}.`, "/staff/attendance", `hr:correction:${decision.id}:decided`)
    : false;
  refresh();
  return { ok: true, message: `${decision.approve ? "Approved. The times asked for now count; the clocked times are kept. It is in the audit log." : "Declined."}${told ? "" : NOT_TOLD}` };
}

export async function decideOvertimeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const { form, decision } = readDecision(formData, "The request is missing. Reload the page.");
  if (!decision) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: row } = await who.supabase.from("overtime_requests").select("employee_id, work_date").eq("id", decision.id).maybeSingle();
  const { error } = await who.supabase.rpc("decide_overtime", { p_request_id: decision.id, p_approve: decision.approve, p_note: decision.note });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  const outcome = decision.approve ? "approved" : "declined";
  const told = row
    ? await tellEmployee(who, row.employee_id, `hr.overtime_${outcome}`, `Your overtime request was ${outcome}`, `Your overtime request for ${formatManilaDay(row.work_date)} was ${outcome}.`, "/staff/overtime", `hr:overtime:${decision.id}:decided`)
    : false;
  refresh();
  return { ok: true, message: `${decision.approve ? "Approved. The overtime counts for as long as it was actually worked." : "Declined."}${told ? "" : NOT_TOLD}` };
}
