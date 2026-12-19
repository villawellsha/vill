"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { hrRole, signedIn } from "@/lib/auth/guards";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { tell } from "@/lib/notify/tell";

/**
 * Leave types, balances and requests (build step 20, rules 63 to 65). Each
 * write is one database function that checks who is calling. A message to a
 * person never carries the reason for a leave.
 */

const YES_NO = ["yes", "no"] as const;

export async function saveLeaveTypeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("leave_type_id");
  const name = form.text("name", { required: "Give the leave type a name.", max: 80 });
  const allowance = form.integer("yearly_allowance_days", { required: "Enter the yearly allowance in days, or 0.", min: 0, max: 366 });
  const paid = form.choice("is_paid", YES_NO, "Say whether the leave is paid.");
  const carries = form.choice("carries_over", YES_NO, "Say whether unused days carry over.");
  const active = form.choice("active", YES_NO, "Say whether the type is in use.");
  if (!form.ok || allowance === null || !paid || !carries || !active) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("save_leave_type", {
    p_id: id, p_name: name, p_yearly_allowance_days: allowance, p_is_paid: paid === "yes", p_carries_over: carries === "yes", p_active: active === "yes",
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: id ? "Saved. Balances already granted are not changed." : "Added. Open the year to grant its allowance." };
}

export async function openLeaveYearAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const year = form.integer("year", { required: "Choose the year.", min: 2000, max: 2100 });
  if (!form.ok || year === null) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data, error } = await who.supabase.rpc("open_leave_year", { p_year: year });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: data === 0 ? `Nothing to add: every allowance of ${year} was already granted.` : `Wrote ${data} ledger row${data === 1 ? "" : "s"} for ${year}.` };
}

export async function adjustLeaveAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const employeeId = form.id("employee_id", { required: "Choose the employee." });
  const typeId = form.id("leave_type_id", { required: "Choose the leave type." });
  const year = form.integer("year", { required: "Choose the year.", min: 2000, max: 2100 });
  const direction = form.choice("direction", ["add", "take"] as const, "Choose to add or to take away.");
  const days = form.integer("days", { required: "Enter the number of days.", min: 1, max: 366 });
  const note = form.text("note", { required: "Say why.", max: 300 });
  if (note !== "" && note.length < 3) form.errors.note = "Say why, in a few words.";
  if (!form.ok || !employeeId || !typeId || year === null || !direction || days === null) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("adjust_leave", { p_employee_id: employeeId, p_leave_type_id: typeId, p_year: year, p_days: direction === "add" ? days : -days, p_note: note });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Written to the leave ledger. The balance follows it." };
}

export async function requestLeaveAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const employeeId = form.id("employee_id");
  const typeId = form.id("leave_type_id", { required: "Choose the kind of leave." });
  const start = form.date("start_date", { required: "Enter the first day of the leave." });
  const end = form.date("end_date", { required: "Enter the last day of the leave." });
  const reason = form.text("reason", { max: 500 });
  if (start && end && end < start) form.errors.end_date = "The last day cannot be before the first.";
  if (!form.ok || !typeId || !start || !end) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("request_leave", { p_leave_type_id: typeId, p_start: start, p_end: end, p_reason: reason, p_employee_id: employeeId });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Filed. A supervisor or HR decides. The balance changes only when it is approved." };
}

const NOT_TOLD = " They could not be notified from this site (no login is linked, or notifications are not set up), so tell them directly.";

export async function decideLeaveAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("request_id", { required: "The request is missing. Reload the page." });
  const decision = form.choice("decision", ["approve", "decline"] as const, "Choose approve or decline.");
  const note = form.text("note", { max: 500 });
  if (decision === "decline" && note.length < 3) form.errors.note = "Say why it is declined.";
  if (!form.ok || !id || !decision) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: row } = await who.supabase.from("leave_requests").select("employee_id").eq("id", id).maybeSingle();
  const { error } = await who.supabase.rpc("decide_leave", { p_request_id: id, p_approve: decision === "approve", p_note: note });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  const outcome = decision === "approve" ? "approved" : "declined";
  let told = false;
  if (row) {
    const { data: employee } = await who.supabase.from("employees").select("profile_id").eq("id", row.employee_id).maybeSingle();
    if (employee?.profile_id) {
      told = await tell({ userId: employee.profile_id, kind: `hr.leave_${outcome}`, title: `Your leave request was ${outcome}`, body: `Your leave request was ${outcome}. Open My leave to see it.`, link: "/staff/leave", dedupeKey: `hr:leave:${id}:decided` });
    }
  }
  refresh();
  return { ok: true, message: `${decision === "approve" ? "Approved. The days were taken from the balance." : "Declined."}${told ? "" : NOT_TOLD}` };
}

export async function cancelLeaveAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("request_id", { required: "The request is missing. Reload the page." });
  if (!form.ok || !id) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("cancel_leave", { p_request_id: id, p_note: "" });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: "Cancelled. If it was approved, its days are back in the balance." };
}
