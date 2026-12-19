"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff, signedIn } from "@/lib/auth/guards";
import { formatManilaDay } from "@/lib/dates";
import { formReader, type FormReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { isUuid } from "@/lib/inventory/ids";
import { pesosToCentavos } from "@/lib/money";
import { NOT_TOLD, tell, tellOffice } from "@/lib/notify/tell";
import { isPrivatePath } from "@/lib/storage/private-paths";
import type { ServerSupabase } from "@/lib/supabase/server";
import { LEASE_REQUEST_TYPES, LEASE_REQUEST_TYPE_LABELS } from "./constants";

/**
 * Leasing (rules 14 to 19 and 52). Every write goes through a database
 * function that checks who is calling and does the whole rule in one
 * transaction; these actions read the form, call it, and tell the tenant.
 */

const told = (saved: boolean, message: string) => (saved ? message : `${message} ${NOT_TOLD}`);

/** An amount typed in pesos, as centavos. */
function money(form: FormReader, name: string, required: string): number | null {
  const typed = form.text(name, { max: 20 });
  if (typed === "") {
    form.errors[name] = required;
    return null;
  }
  const centavos = pesosToCentavos(typed);
  if (centavos === null) {
    form.errors[name] = "Enter an amount in pesos, for example 8500 or 8,500.50.";
    return null;
  }
  return centavos;
}

/** The login of a lease's tenant, to tell them. Null when it cannot be read. */
async function tenantOf(supabase: ServerSupabase, leaseId: string): Promise<string | null> {
  const { data: lease } = await supabase.from("leases").select("tenant_id").eq("id", leaseId).maybeSingle();
  if (!lease?.tenant_id) return null;
  const { data: tenant } = await supabase.from("tenants").select("profile_id").eq("id", lease.tenant_id).maybeSingle();
  return tenant?.profile_id ?? null;
}

async function tellTenant(supabase: ServerSupabase, leaseId: string, message: { kind: string; title: string; body: string; dedupeKey: string }): Promise<boolean> {
  const userId = await tenantOf(supabase, leaseId);
  return userId ? tell({ userId, link: "/account/lease", ...message }) : false;
}

// ---------------------------------------------------------------------------
// Office staff
// ---------------------------------------------------------------------------

export async function saveLeaseTermsAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("id");
  const start = form.date("start_date", { required: "Enter the start date." });
  const end = form.date("end_date", { required: "Enter the end date." });
  const rent = money(form, "rent", "Enter the monthly rent.");
  const dueDay = form.integer("due_day", { required: "Enter the day of the month rent is due.", min: 1, max: 31 });
  const deposit = money(form, "deposit", "Enter the deposit. Use 0 for none.");
  const advance = money(form, "advance", "Enter the advance. Use 0 for none.");
  if (start && end && end < start) form.errors.end_date = "The end date must be on or after the start date.";
  if (rent !== null && rent <= 0) form.errors.rent = "Enter the monthly rent.";
  if (!form.ok || !start || !end || rent === null || dueDay === null || deposit === null || advance === null) return form.failed();
  if (!leaseId) return { ok: false, message: "That lease could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("save_lease_terms", {
    p_lease_id: leaseId,
    p_start_date: start,
    p_end_date: end,
    p_monthly_rent_centavos: rent,
    p_due_day: dueDay,
    p_deposit_centavos: deposit,
    p_advance_centavos: advance,
  });
  if (error) return { ok: false, message: dbMessage(error, "The terms were not saved. Try again."), values: form.values };
  refresh();
  return { ok: true, message: "Terms saved." };
}

export async function saveTenantAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const tenantId = form.id("id");
  const legalName = form.text("legal_name", { required: "Enter the tenant's legal name.", max: 200 });
  const mobile = form.text("mobile", { max: 40 });
  const emergency = form.text("emergency_contact", { max: 300 });
  const notes = form.text("notes", { max: 2000, multiline: true });
  if (!form.ok) return form.failed();
  if (!tenantId) return { ok: false, message: "That tenant could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("save_tenant", { p_tenant_id: tenantId, p_legal_name: legalName, p_mobile: mobile, p_emergency_contact: emergency, p_notes: notes });
  if (error) return { ok: false, message: dbMessage(error, "The tenant's record was not saved. Try again."), values: form.values };
  refresh();
  return { ok: true, message: "Tenant record saved." };
}

export async function setContractAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const leaseId = formData.get("id");
  const path = formData.get("contract_path");
  if (!isUuid(leaseId)) return { ok: false, message: "That lease could not be found." };
  if (!isPrivatePath(path, "contracts")) return { ok: false, message: "Choose the contract file first, and wait for it to upload." };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("set_lease_contract", { p_lease_id: leaseId, p_path: path });
  if (error) return { ok: false, message: dbMessage(error, "The contract was not attached. Try again.") };
  refresh();
  return { ok: true, message: "Contract attached." };
}

export async function activateLeaseAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const leaseId = formData.get("id");
  if (!isUuid(leaseId)) return { ok: false, message: "That lease could not be found." };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("activate_lease", { p_lease_id: leaseId });
  if (error) return { ok: false, message: dbMessage(error, "The lease was not activated. Nothing was changed.") };
  const saved = await tellTenant(who.supabase, leaseId, {
    kind: "lease.activated",
    title: "Your lease is active",
    body: "Your lease has started. Its terms and what is due are in your account.",
    dedupeKey: `lease:${leaseId}:activated`,
  });
  refresh();
  return { ok: true, message: told(saved, "Lease activated. The place is now Occupied and the charges were created.") };
}

export async function cancelLeaseAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("id");
  const reason = form.text("reason", { required: "Give a reason.", max: 1000 });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Give a reason.";
  if (!form.ok) return form.failed("Nothing was changed.");
  if (!leaseId) return { ok: false, message: "That lease could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("cancel_lease", { p_lease_id: leaseId, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error, "The lease was not cancelled. Try again."), values: form.values };
  refresh();
  return { ok: true, message: "Draft lease cancelled. A hold on the place, if any, is still there: end it under Applications and holds." };
}

export async function recordNoticeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("id");
  const noticeDate = form.date("notice_date");
  const endDate = form.date("end_date", { required: "Enter the tenant's last day." });
  if (!form.ok || !endDate) return form.failed("Nothing was changed.");
  if (!leaseId) return { ok: false, message: "That lease could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("record_notice", { p_lease_id: leaseId, p_notice_date: noticeDate, p_end_date: endDate });
  if (error) return { ok: false, message: dbMessage(error, "The notice was not recorded. Nothing was changed."), values: form.values };
  const saved = await tellTenant(who.supabase, leaseId, {
    kind: "lease.notice",
    title: "Notice to vacate recorded",
    body: `Your last day is ${formatManilaDay(endDate)}. Rent after that day was removed from what you owe.`,
    dedupeKey: `lease:${leaseId}:notice:${endDate}`,
  });
  refresh();
  return { ok: true, message: told(saved, `Notice recorded. The last day is ${formatManilaDay(endDate)}; rent after it was voided.`) };
}

export async function endLeaseAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("id");
  const reason = form.text("reason", { max: 1000 });
  if (!form.ok) return form.failed("Nothing was changed.");
  if (!leaseId) return { ok: false, message: "That lease could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("end_lease", { p_lease_id: leaseId, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error, "The lease was not ended. Nothing was changed."), values: form.values };
  const saved = await tellTenant(who.supabase, leaseId, {
    kind: "lease.ended",
    title: "Your lease has ended",
    body: "Your lease has ended. Anything still owed stays listed in your account.",
    dedupeKey: `lease:${leaseId}:ended`,
  });
  refresh();
  return { ok: true, message: told(saved, "Lease ended. The place is available again.") };
}

export async function decideLeaseRequestAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const requestId = form.id("id");
  const leaseId = form.id("lease_id");
  const decision = form.choice("decision", ["approve", "decline"] as const, "Choose to approve or to decline.");
  const note = form.text("note", { max: 1000, multiline: true });
  if (decision === "decline" && note.length < 3) form.errors.note = "Give a reason for declining. The tenant is told.";
  if (!form.ok || !decision) return form.failed("Nothing was changed.");
  if (!requestId || !leaseId) return { ok: false, message: "That request could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("decide_lease_request", { p_request_id: requestId, p_approve: decision === "approve", p_note: note });
  if (error) return { ok: false, message: dbMessage(error, "The request was not decided. Nothing was changed."), values: form.values };
  const saved = await tellTenant(who.supabase, leaseId, {
    kind: `lease.request_${decision === "approve" ? "approved" : "declined"}`,
    title: decision === "approve" ? "Your request was approved" : "Your request was declined",
    body: decision === "approve" ? "Your lease was changed as you asked. See the new dates and charges in your account." : `Reason: ${note}`,
    dedupeKey: `lease_request:${requestId}:decided`,
  });
  refresh();
  return { ok: true, message: told(saved, decision === "approve" ? "Approved. The lease dates and charges were updated." : "Declined.") };
}

// ---------------------------------------------------------------------------
// The tenant (and office staff, for a request made in person)
// ---------------------------------------------------------------------------

export async function requestLeaseChangeAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("lease_id");
  const type = form.choice("type", LEASE_REQUEST_TYPES, "Choose what you are asking for.");
  const date = form.date("date", { required: "Enter the last day you are asking for." });
  const reason = form.text("reason", { max: 1000, multiline: true });
  if (!form.ok || !type || !date) return form.failed("Nothing was sent. Fix the marked fields and send again.");
  if (!leaseId) return { ok: false, message: "That lease could not be found.", values: form.values };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: requestId, error } = await who.supabase.rpc("request_lease_change", { p_lease_id: leaseId, p_type: type, p_date: date, p_reason: reason });
  if (error || !requestId) return { ok: false, message: dbMessage(error ?? {}, "The request was not sent. Try again."), values: form.values };
  await tellOffice({
    kind: "lease.request",
    title: `Lease request: ${LEASE_REQUEST_TYPE_LABELS[type].toLowerCase()}`,
    body: `A tenant asked for ${formatManilaDay(date)} as their last day. Open the lease to decide.`,
    link: `/admin/leases/${leaseId}`,
    dedupeKey: `lease_request:${requestId}:sent`,
  });
  refresh();
  return { ok: true, message: "Request sent. Our staff will answer it; you will see the answer here." };
}
