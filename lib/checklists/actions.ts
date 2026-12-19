"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff, signedIn } from "@/lib/auth/guards";
import { OFFLINE_METHODS } from "@/lib/billing/constants";
import { ASSET_CONDITIONS } from "@/lib/assets/constants";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { isUuid } from "@/lib/inventory/ids";
import { formatPesos, pesosToCentavos } from "@/lib/money";
import { NOT_TOLD, tell, tellOffice } from "@/lib/notify/tell";
import { isPrivatePath } from "@/lib/storage/private-paths";
import type { ServerSupabase } from "@/lib/supabase/server";
import { INSPECTION_KIND_LABELS } from "./constants";

/**
 * Checklists and deposits (rules 19 to 22). Each write is one database
 * function that checks who is calling and does the whole rule in one
 * transaction; these actions read the form and call it.
 */

/** The login of a lease's tenant. Null when the caller cannot read it (a caretaker cannot). */
async function tenantOf(supabase: ServerSupabase, leaseId: string): Promise<string | null> {
  const { data: lease } = await supabase.from("leases").select("tenant_id").eq("id", leaseId).maybeSingle();
  if (!lease?.tenant_id) return null;
  const { data: tenant } = await supabase.from("tenants").select("profile_id").eq("id", lease.tenant_id).maybeSingle();
  return tenant?.profile_id ?? null;
}

/** Opens (or makes) the checklist of a lease and goes to it. */
export async function openChecklistAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("lease_id", { required: "The lease is missing. Reload the page." });
  const kind = form.choice("kind", ["move_in", "move_out"] as const);
  if (!form.ok || !leaseId || !kind) return form.failed("Nothing was opened. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { data: id, error } = kind === "move_in" ? await who.supabase.rpc("open_move_in", { p_lease_id: leaseId }) : await who.supabase.rpc("start_move_out", { p_lease_id: leaseId });
  if (error || !isUuid(id)) return { ok: false, message: dbMessage(error ?? {}, "The checklist could not be opened. Try again.") };
  redirect(`/admin/checklists/${id}`);
}

export async function addChecklistItemAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("inspection_id", { required: "The checklist is missing. Reload the page." });
  const label = form.text("label", { required: "Name the area or item.", max: 200 });
  if (!form.ok || !id) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("add_inspection_item", { p_inspection_id: id, p_label: label });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Line added." };
}

export async function removeChecklistItemAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("item_id", { required: "The line is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was removed. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("remove_inspection_item", { p_item_id: id });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was removed. Try again.") };
  refresh();
  return { ok: true, message: "Line removed." };
}

/** Condition, note and photos of one line (rule 20). Office staff may set the damage amount in the same form (rule 21). */
export async function saveChecklistItemAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("item_id", { required: "The line is missing. Reload the page." });
  const condition = form.choice("condition", ASSET_CONDITIONS, "Choose the condition.");
  const note = form.text("note", { max: 1000, multiline: true });
  const strings = (name: string) => formData.getAll(name).filter((value): value is string => typeof value === "string" && value !== "");
  const dropped = new Set(strings("drop"));
  const kept = strings("photo").filter((path) => !dropped.has(path));
  const added = strings("new_photo");
  const damageTyped = formData.has("damage") ? form.text("damage", { max: 20 }) : null;
  let damage: number | null = null;
  if (damageTyped !== null) {
    damage = damageTyped === "" ? 0 : pesosToCentavos(damageTyped);
    if (damage === null) form.errors.damage = "Enter an amount in pesos, for example 1500 or 1,500.50.";
  }
  if (!form.ok || !id || !condition) return form.failed();

  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  if (added.some((path) => !isPrivatePath(path, "checklists", who.viewer.id) || path.endsWith(".pdf"))) {
    return { ok: false, message: "The photo must be a JPG, PNG or WebP picture. Choose it again.", values: form.values };
  }
  const photos = [...new Set([...kept, ...added])];
  const { error } = await who.supabase.rpc("save_inspection_item", { p_item_id: id, p_condition: condition, p_note: note, p_photos: photos });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  if (damage !== null) {
    const { error: damageError } = await who.supabase.rpc("set_item_damage", { p_item_id: id, p_amount_centavos: damage });
    if (damageError) {
      refresh();
      return { ok: false, message: `The condition was saved, but not the damage amount. ${dbMessage(damageError)}`, values: form.values };
    }
  }
  refresh();
  return { ok: true, message: photos.length === 0 ? "Saved. This line still needs at least one photo." : "Saved." };
}

export async function completeChecklistAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("inspection_id", { required: "The checklist is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was completed. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { data: inspection } = await who.supabase.from("inspections").select("lease_id, kind").eq("id", id).maybeSingle();
  const { data: summary, error } = await who.supabase.rpc("complete_inspection", { p_inspection_id: id });
  if (error) return { ok: false, message: dbMessage(error, "The checklist was not completed. Try again.") };

  let saved = false;
  if (inspection) {
    const label = INSPECTION_KIND_LABELS[inspection.kind].toLowerCase();
    const userId = await tenantOf(who.supabase, inspection.lease_id);
    if (userId) {
      saved = await tell({
        userId,
        kind: "inspection.completed",
        title: `Your ${label} is ready`,
        body:
          inspection.kind === "move_out" && summary
            ? `Read it and acknowledge it. Left of your deposit to be returned: ${formatPesos(summary.to_refund_centavos ?? 0)}.`
            : "Read it and acknowledge it.",
        link: `/account/checklists/${id}`,
        dedupeKey: `inspection:${id}:completed`,
      });
    } else {
      // A caretaker cannot read who the tenant is: the office is told, and tells the tenant.
      saved = await tellOffice({ kind: "inspection.completed", title: `A ${label} was completed`, body: "Open it to see it. The tenant can acknowledge it under My account.", link: `/admin/checklists/${id}`, dedupeKey: `inspection:${id}:completed:office` });
    }
  }
  refresh();
  const done = inspection?.kind === "move_out" ? "Completed. The deposit was settled as shown below, and the lease can now be ended." : "Completed. It can no longer be edited.";
  return { ok: true, message: saved ? done : `${done} ${NOT_TOLD}` };
}

/** The tenant acknowledges a completed checklist (rule 20). */
export async function acknowledgeChecklistAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("inspection_id", { required: "The checklist is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was saved. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("acknowledge_inspection", { p_inspection_id: id });
  if (error) return { ok: false, message: dbMessage(error) };
  refresh();
  return { ok: true, message: "Acknowledged. Thank you." };
}

/** Rule 22: office staff record the deposit money handed back. */
export async function refundDepositAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("lease_id", { required: "The lease is missing. Reload the page." });
  const typed = form.text("amount", { required: "Enter the amount handed back.", max: 20 });
  const amount = typed === "" ? null : pesosToCentavos(typed);
  if (typed !== "" && amount === null) form.errors.amount = "Enter an amount in pesos, for example 8500 or 8,500.50.";
  const method = form.choice("method", OFFLINE_METHODS, "Choose how it was handed back.");
  const reference = form.text("reference", { max: 100 });
  const note = form.text("note", { max: 400 });
  if (!form.ok || !leaseId || amount === null || !method) return form.failed();
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: id, error } = await who.supabase.rpc("refund_deposit", { p_lease_id: leaseId, p_amount_centavos: amount, p_method: method, p_reference: reference, p_note: note });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  const userId = await tenantOf(who.supabase, leaseId);
  const saved = userId
    ? await tell({ userId, kind: "deposit.refunded", title: "Your deposit was returned", body: `${formatPesos(amount)} of your security deposit was returned.`, link: "/account/checklists", dedupeKey: `deposit:${id}` })
    : false;
  refresh();
  return { ok: true, message: saved ? "Recorded. The tenant was told." : `Recorded. ${NOT_TOLD}` };
}
