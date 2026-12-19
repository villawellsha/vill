"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff } from "@/lib/auth/guards";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { pesosToCentavos } from "@/lib/money";
import { isPrivatePath } from "@/lib/storage/private-paths";
import { EXPENSE_CATEGORIES } from "./constants";

/**
 * Expenses (rules 73 and 74). Each write is one database function that
 * checks who is calling, including who may enter payroll cost; these actions
 * read the form and call it. Amounts are never logged.
 */

function receipt(formData: FormData, viewerId: string): { path: string | null } | { error: string } {
  const posted = formData.get("receipt_path");
  if (typeof posted !== "string" || posted === "") return { path: null };
  if (!isPrivatePath(posted, "expenses", viewerId)) return { error: "The receipt must be a JPG, PNG, WebP or PDF file. Choose it again." };
  return { path: posted };
}

export async function recordExpenseAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const expenseDate = form.date("expense_date", { required: "Enter the date of the expense." });
  const propertyId = form.id("property_id");
  const category = form.choice("category", EXPENSE_CATEGORIES, "Choose the kind of expense.");
  const typed = form.text("amount", { required: "Enter the amount.", max: 20 });
  const amount = typed === "" ? null : pesosToCentavos(typed);
  if (typed !== "" && (amount === null || amount <= 0)) form.errors.amount = "Enter an amount in pesos, for example 8500 or 8,500.50.";
  const description = form.text("description", { max: 500 });
  if (!form.ok || !expenseDate || !category || amount === null) return form.failed();
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const file = receipt(formData, who.viewer.id);
  if ("error" in file) return { ok: false, message: file.error, values: form.values };
  const { error } = await who.supabase.rpc("record_expense", {
    p_expense_date: expenseDate,
    p_property_id: propertyId,
    p_category: category,
    p_amount_centavos: amount,
    p_description: description,
    p_receipt_path: file.path,
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Recorded." };
}

/** Rule 74: only the note and the receipt change. Anything else is a void and a new expense. */
export async function editExpenseAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("expense_id", { required: "The expense is missing. Reload the page." });
  const description = form.text("description", { max: 500 });
  if (!form.ok || !id) return form.failed();
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const file = receipt(formData, who.viewer.id);
  if ("error" in file) return { ok: false, message: file.error, values: form.values };
  const { error } = await who.supabase.rpc("edit_expense", { p_expense_id: id, p_description: description, p_receipt_path: file.path });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Saved. The change is in the audit log." };
}

/** Rule 74: the admin voids an expense, with a reason. */
export async function voidExpenseAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("expense_id", { required: "The expense is missing. Reload the page." });
  const reason = form.text("reason", { required: "Say why this expense is voided.", max: 300 });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Say why this expense is voided.";
  if (!form.ok || !id) return form.failed();
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("void_expense", { p_expense_id: id, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Voided. It is in the audit log. Enter the correct expense as a new one." };
}
