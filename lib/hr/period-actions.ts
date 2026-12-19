"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/auth/form-state";
import { hrRole, signedIn } from "@/lib/auth/guards";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { pesosToCentavos } from "@/lib/money";
import { ADJUSTMENT_ITEMS } from "./payroll-export";

/**
 * Pay periods, adjustments and payroll cost (build step 21, rules 66 to 69).
 * Each write is one database function that checks who is calling. Nothing
 * here is logged, and no message carries a figure or a rate.
 */

export async function savePayPeriodAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const start = form.date("start_date", { required: "Enter the first day." });
  const end = form.date("end_date", { required: "Enter the last day." });
  if (start && end && end < start) form.errors.end_date = "The last day cannot be before the first.";
  if (!form.ok || !start || !end) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("save_pay_period", { p_start: start, p_end: end });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Made. It is open." };
}

export async function setPayPeriodStatusAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("period_id", { required: "The pay period is missing. Reload the page." });
  const status = form.choice("status", ["open", "review"] as const, "Choose open or review.");
  if (!form.ok || !id || !status) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("set_pay_period_status", { p_period_id: id, p_status: status });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: status === "review" ? "Sent to review." : "Open again." };
}

export async function deletePayPeriodAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("period_id", { required: "The pay period is missing. Reload the page." });
  if (!form.ok || !id) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("delete_pay_period", { p_period_id: id });
  if (error) return { ok: false, message: dbMessage(error) };
  redirect("/admin/hr/periods");
}

/** Rules 67 to 69: payroll or the admin. The database checks again and writes the audit row. */
export async function lockPayPeriodAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("period_id", { required: "The pay period is missing. Reload the page." });
  if (!form.ok || !id) return form.failed();
  const who = await hrRole("payroll");
  if (!who.ok) return { ok: false, message: who.message };
  const { data, error } = await who.supabase.rpc("lock_pay_period", { p_period_id: id });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: `Locked. Payroll inputs were made for ${data} employee${data === 1 ? "" : "s"}. It is in the audit log.` };
}

export async function addAdjustmentAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const employeeId = form.id("employee_id", { required: "Choose the employee." });
  const forDate = form.date("for_date", { required: "Enter the date being corrected." });
  const item = form.choice("item", Object.keys(ADJUSTMENT_ITEMS), "Choose which figure to adjust.");
  const direction = form.choice("direction", ["add", "take"] as const, "Choose to add or to take away.");
  const amount = form.integer("amount", { required: "Enter by how much, in minutes or days.", min: 1, max: 100000 });
  const note = form.text("note", { required: "Say why.", max: 300 });
  if (note !== "" && note.length < 3) form.errors.note = "Say why, in a few words.";
  if (!form.ok || !employeeId || !forDate || !item || !direction || amount === null) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("add_payroll_adjustment", { p_employee_id: employeeId, p_for_date: forDate, p_item: item, p_amount: direction === "add" ? amount : -amount, p_note: note });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Entered in the next open pay period. It goes out with that period's export." };
}

export async function removeAdjustmentAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("adjustment_id", { required: "The adjustment is missing. Reload the page." });
  if (!form.ok || !id) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("remove_payroll_adjustment", { p_adjustment_id: id });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: "Removed." };
}

/**
 * Rule 73: payroll cost is an expense of category `payroll`, recorded by the
 * payroll officer or the admin. It takes no receipt file. The amount is never
 * logged.
 */
export async function recordPayrollCostAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const expenseDate = form.date("expense_date", { required: "Enter the date paid." });
  const propertyId = form.id("property_id");
  const typed = form.text("amount", { required: "Enter the amount.", max: 20 });
  const amount = typed === "" ? null : pesosToCentavos(typed);
  if (typed !== "" && (amount === null || amount <= 0)) form.errors.amount = "Enter an amount in pesos, for example 85000 or 85,000.50.";
  const description = form.text("description", { max: 500 });
  if (!form.ok || !expenseDate || amount === null) return form.failed();
  const who = await hrRole("payroll");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("record_expense", {
    p_expense_date: expenseDate, p_property_id: propertyId, p_category: "payroll", p_amount_centavos: amount, p_description: description, p_receipt_path: null,
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Recorded." };
}
