"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff, signedIn } from "@/lib/auth/guards";
import { formReader, type FormReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { pesosToCentavos } from "@/lib/money";
import { NOT_TOLD, tell } from "@/lib/notify/tell";
import { isPrivatePath } from "@/lib/storage/private-paths";
import { KEY_ACTIONS, METER_TYPES } from "./constants";

/**
 * Assets, keys and meters (rules 23 to 27). The database functions and Row
 * Level Security check who is calling; these actions read the form and call
 * them as the signed-in person.
 */

/** The unit or bed a form is about. */
function place(form: FormReader): { unit_id: string | null; bed_id: string | null } | null {
  const kind = form.choice("kind", ["unit", "bed"] as const);
  const id = form.id("place_id", { required: "The place is missing. Reload the page." });
  if (!kind || !id) return null;
  return kind === "unit" ? { unit_id: id, bed_id: null } : { unit_id: null, bed_id: id };
}

function optionalMoney(form: FormReader, name: string): number | null {
  const typed = form.text(name, { max: 20 });
  if (typed === "") return null;
  const centavos = pesosToCentavos(typed);
  if (centavos === null) form.errors[name] = "Enter an amount in pesos, for example 8500 or 8,500.50.";
  return centavos;
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export async function saveAssetAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id");
  const where = id ? null : place(form);
  const name = form.text("name", { required: "Enter what the item is.", max: 200 });
  const category = form.text("category", { max: 100 });
  const serial = form.text("serial", { max: 100 });
  const purchaseDate = form.date("purchase_date");
  const cost = optionalMoney(form, "purchase_cost");
  const notes = form.text("notes", { max: 1000, multiline: true });
  if (!form.ok || (!id && !where)) return form.failed();

  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };

  const details = { name, category, serial, purchase_date: purchaseDate, purchase_cost_centavos: cost, notes };
  if (id) {
    const { data, error } = await who.supabase.from("assets").update(details).eq("id", id).select("id");
    if (error) return { ok: false, message: dbMessage(error), values: form.values };
    if (!data || data.length === 0) return { ok: false, message: "That item was not found.", values: form.values };
    refresh();
    return { ok: true, message: "Saved." };
  }
  const { error } = await who.supabase.from("assets").insert({ ...where, ...details });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Item added. Its condition starts as Good and changes only through a checklist or a maintenance ticket." };
}

/** Put an item away (it stays in the history), or bring it back. */
export async function setAssetActiveAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The item is missing. Reload the page." });
  const active = form.choice("active", ["yes", "no"] as const);
  if (!form.ok || !id || !active) return form.failed("Nothing was changed. Reload the page and try again.");
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.from("assets").update({ active: active === "yes" }).eq("id", id);
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
  refresh();
  return { ok: true, message: active === "yes" ? "The item is back on the list." : "The item is marked as removed. Its history is kept." };
}

export async function deleteAssetAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The item is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was deleted. Reload the page and try again.");
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.from("assets").delete().eq("id", id);
  if (error) {
    return { ok: false, message: error.code === "23503" ? "A checklist or a ticket names this item, so it cannot be deleted. Mark it as removed instead." : dbMessage(error, "Nothing was deleted. Try again.") };
  }
  refresh();
  return { ok: true, message: "Item deleted." };
}

// ---------------------------------------------------------------------------
// Keys (rule 23)
// ---------------------------------------------------------------------------

export async function recordKeyAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const where = place(form);
  const label = form.text("label", { required: "Enter which key, for example Main door 1.", max: 100 });
  const action = form.choice("action", KEY_ACTIONS, "Choose what happened to the key.");
  const holder = form.choice("holder", ["tenant", "other"] as const);
  const toWhom = form.text("to_whom", { max: 200 });
  const note = form.text("note", { max: 500 });
  if (action === "issued" && holder === "other" && toWhom === "") form.errors.to_whom = "Enter who has the key.";
  if (!form.ok || !where || !action) return form.failed();

  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("record_key", {
    p_unit_id: where.unit_id,
    p_bed_id: where.bed_id,
    p_label: label,
    p_action: action,
    p_to_whom: toWhom,
    p_to_tenant: action === "issued" && holder === "tenant",
    p_note: note,
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: action === "lost" ? "The key is marked lost. This is in the audit log." : "Recorded in the key log." };
}

// ---------------------------------------------------------------------------
// Meters (rule 24)
// ---------------------------------------------------------------------------

export async function recordMeterReadingAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const unitId = form.id("unit_id", { required: "The unit is missing. Reload the page." });
  const type = form.choice("meter_type", METER_TYPES, "Choose the meter.");
  const typed = form.text("reading", { required: "Enter the number on the meter.", max: 20 }).replace(/,/g, "");
  const readDate = form.date("read_date");
  const newMeter = form.checked("new_meter");
  const note = form.text("note", { max: 500 });
  const posted = formData.get("photo_path");
  const photoPath = typeof posted === "string" && posted !== "" ? posted : null;
  if (typed !== "" && !/^\d{1,9}(\.\d{1,2})?$/.test(typed)) form.errors.reading = "Enter the number on the meter, for example 1520 or 1520.5.";
  if (newMeter && note.length < 3) form.errors.note = "Say why a new meter starts, for example that the old one was replaced.";
  if (!form.ok || !unitId || !type) return form.failed();

  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  if (photoPath !== null && (!isPrivatePath(photoPath, "meters", who.viewer.id) || photoPath.endsWith(".pdf"))) {
    return { ok: false, message: "The photo must be a JPG, PNG or WebP picture. Choose it again.", values: form.values };
  }
  const { error } = await who.supabase.rpc("record_meter_reading", {
    p_unit_id: unitId,
    p_meter_type: type,
    p_reading: Number(typed),
    p_read_date: readDate,
    p_photo_path: photoPath,
    p_new_meter: newMeter,
    p_note: note,
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Reading saved." };
}

export async function deleteMeterReadingAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The reading is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was deleted. Reload the page and try again.");
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("delete_meter_reading", { p_reading_id: id });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was deleted. Try again.") };
  refresh();
  return { ok: true, message: "Reading deleted." };
}

/** Rule 24: one utility charge on the active lease, once. */
export async function chargeMeterReadingAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The reading is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("No charge was made. Reload the page and try again.");
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { data: chargeId, error } = await who.supabase.rpc("charge_meter_reading", { p_reading_id: id });
  if (error) return { ok: false, message: dbMessage(error, "No charge was made. Try again.") };

  let saved = false;
  const { data: charge } = await who.supabase.from("charges").select("id, lease_id, description, amount_centavos, due_date").eq("id", chargeId).maybeSingle();
  if (charge) {
    const { data: lease } = await who.supabase.from("leases").select("tenant_id").eq("id", charge.lease_id).maybeSingle();
    const { data: tenant } = lease?.tenant_id ? await who.supabase.from("tenants").select("profile_id").eq("id", lease.tenant_id).maybeSingle() : { data: null };
    if (tenant?.profile_id) {
      saved = await tell({
        userId: tenant.profile_id,
        kind: "charge.utility",
        title: "A utility charge was added",
        body: `${charge.description}. Due ${charge.due_date}.`,
        link: "/account/payments",
        dedupeKey: `charge.utility:${charge.id}`,
      });
    }
  }
  refresh();
  return { ok: true, message: saved ? "Charge made on the active lease. The tenant was told." : `Charge made on the active lease. ${NOT_TOLD}` };
}
