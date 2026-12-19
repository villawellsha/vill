"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { hrRole } from "@/lib/auth/guards";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { pesosToCentavos } from "@/lib/money";
import { HR_BUCKET } from "@/lib/storage/buckets";
import { DOCUMENT_KINDS, PAY_TYPES, PRIVATE_FIELDS, isHrFilePath } from "./constants";

/**
 * HR records (build step 18, rules 53 to 56 and 69). Each write is one
 * database function that checks who is calling and writes the audit row;
 * these actions read the form and call it. Nothing typed here is logged, and
 * a refusal never repeats a private value back in its message.
 */

const MISSING = "The employee is missing. Reload the page.";

export async function saveEmployeeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("employee_id");
  const employeeNo = form.text("employee_no", { max: 40 });
  const fullName = form.text("full_name", { required: "Enter the person's full name.", max: 200 });
  if (fullName !== "" && fullName.length < 2) form.errors.full_name = "Enter the person's full name.";
  const position = form.text("position", { max: 120 });
  const propertyId = form.id("property_id");
  const supervisorId = form.id("supervisor_id");
  const hiredOn = form.date("hired_on");
  const endedOn = form.date("ended_on");
  const status = form.choice("status", ["active", "inactive"] as const, "Choose active or inactive.");
  if (!form.ok || !status) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("save_employee", {
    p_employee_id: id,
    p_employee_no: employeeNo,
    p_full_name: fullName,
    p_position: position,
    p_property_id: propertyId,
    p_supervisor_id: supervisorId,
    p_hired_on: hiredOn,
    p_ended_on: endedOn,
    p_status: status,
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: id ? "Saved." : "Added. Open the record to add private details, pay and documents." };
}

/** Rule 54: the login's role becomes Employee when it was Tenant. */
export async function linkLoginAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("employee_id", { required: MISSING });
  const email = form.text("email", { required: "Enter the email address the person signs in with.", max: 320 });
  if (!form.ok || !id) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("link_employee_login", { p_employee_id: id, p_email: email });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Linked. The person now has staff self-service." };
}

export async function unlinkLoginAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("employee_id", { required: MISSING });
  if (!form.ok || !id) return form.failed(MISSING);
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("unlink_employee_login", { p_employee_id: id });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: "The link was removed." };
}

/** Rules 55 and 69: only the fields on the form are sent; the audit row names the ones that changed. */
export async function savePrivateAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("employee_id", { required: MISSING });
  const values: Record<string, string> = {};
  for (const field of PRIVATE_FIELDS) {
    values[field.name] = field.kind === "date" ? (form.date(field.name) ?? "") : form.text(field.name, { max: field.max });
  }
  if (!form.ok || !id) return form.failed();
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data, error } = await who.supabase.rpc("save_employee_private", { p_employee_id: id, p_values: values });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: data === 0 ? "Nothing changed." : "Saved. The change is in the audit log, without the details themselves." };
}

/** Rule 56: a new row. An earlier row is never changed. */
export async function addCompensationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("employee_id", { required: MISSING });
  const effectiveDate = form.date("effective_date", { required: "Enter the date this pay starts." });
  const payType = form.choice("pay_type", PAY_TYPES, "Choose whether the pay is per month, per day or per hour.");
  const typed = form.text("rate", { required: "Enter the amount.", max: 20 });
  const rate = typed === "" ? null : pesosToCentavos(typed);
  if (typed !== "" && (rate === null || rate <= 0)) form.errors.rate = "Enter an amount in pesos, for example 18000 or 18,000.50.";
  const note = form.text("note", { max: 300 });
  if (!form.ok || !id || !effectiveDate || !payType || rate === null) return form.failed();
  const who = await hrRole("payroll");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("add_compensation", {
    p_employee_id: id,
    p_effective_date: effectiveDate,
    p_pay_type: payType,
    p_rate_centavos: rate,
    p_note: note,
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Added. Earlier pay rows stay as they are." };
}

export async function addDocumentAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("employee_id", { required: MISSING });
  const title = form.text("title", { required: "Give the document a title.", max: 200 });
  if (title !== "" && title.length < 2) form.errors.title = "Give the document a title.";
  const kind = form.choice("kind", DOCUMENT_KINDS, "Choose the kind of document.");
  const shared = form.choice("shared", ["yes", "no"] as const, "Choose who sees it.") === "yes";
  const path = formData.get("file_path");
  if (!form.ok || !id || !kind) return form.failed();
  if (!isHrFilePath(path, id)) return { ok: false, message: "Choose the file first, and wait until it says it is attached.", values: form.values };
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("add_employee_document", { p_employee_id: id, p_title: title, p_kind: kind, p_file_path: path, p_shared: shared });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: shared ? "Added. The employee sees it under My documents." : "Added. Only HR sees it." };
}

export async function removeDocumentAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("document_id", { required: "The document is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("The document is missing. Reload the page.");
  const who = await hrRole("hr");
  if (!who.ok) return { ok: false, message: who.message };
  const { data: path, error } = await who.supabase.rpc("remove_employee_document", { p_document_id: id });
  if (error) return { ok: false, message: dbMessage(error) };
  // The record is gone; now the file. The bucket's own policy decides whether this person may delete it.
  const removed = path ? await who.supabase.storage.from(HR_BUCKET).remove([path]) : { error: null };
  refresh();
  return removed.error
    ? { ok: true, message: "The document was removed from the record, but its file could not be deleted. Ask the admin to delete it from storage." }
    : { ok: true, message: "Removed." };
}
