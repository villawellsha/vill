"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff, signedIn } from "@/lib/auth/guards";
import { ASSET_CONDITIONS } from "@/lib/assets/constants";
import { privilegedConfigured, privilegedSql } from "@/lib/db/privileged";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { isUuid } from "@/lib/inventory/ids";
import { pesosToCentavos } from "@/lib/money";
import { NOT_TOLD, tell, tellOffice } from "@/lib/notify/tell";
import { isPrivatePath } from "@/lib/storage/private-paths";
import type { AssetCondition } from "@/lib/supabase/database.types";

/**
 * Maintenance tickets (rules 10, 19, 25). Each write is one database
 * function that checks who is calling; these actions read the form, call
 * it, and tell the people who need to know.
 */

/** A photo uploaded with the form, checked to be the caller's own picture in the tickets folder. */
function newPhoto(formData: FormData, viewerId: string): { photos: string[] } | { error: string } {
  const posted = formData.get("new_photo");
  if (typeof posted !== "string" || posted === "") return { photos: [] };
  if (!isPrivatePath(posted, "tickets", viewerId) || posted.endsWith(".pdf")) return { error: "The photo must be a JPG, PNG or WebP picture. Choose it again." };
  return { photos: [posted] };
}

function optionalCondition(formData: FormData): AssetCondition | null {
  const posted = formData.get("asset_condition");
  return (ASSET_CONDITIONS as readonly string[]).includes(String(posted)) ? (posted as AssetCondition) : null;
}

/** The caretakers of a property. Empty when they cannot be read from here. Nothing is logged. */
async function caretakersOf(propertyId: string): Promise<string[]> {
  if (!privilegedConfigured()) return [];
  try {
    const rows = await privilegedSql().query<{ profile_id: string }>("select profile_id from rentals.property_staff where property_id = $1", [propertyId]);
    return rows.map((row) => row.profile_id);
  } catch {
    return [];
  }
}

/** Office staff or a caretaker open a ticket. */
export async function openTicketAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const place = form.text("place", { required: "Choose the unit or bed.", max: 60 });
  const [kind, placeId] = place.split(":");
  if (place !== "" && ((kind !== "unit" && kind !== "bed") || !isUuid(placeId))) form.errors.place = "Choose the unit or bed.";
  const title = form.text("title", { required: "Say in a few words what is wrong.", max: 200 });
  const description = form.text("description", { max: 2000, multiline: true });
  const blocking = form.checked("blocking");
  const assetId = form.id("asset_id");
  if (title !== "" && title.length < 3) form.errors.title = "Say in a few words what is wrong.";
  if (!form.ok) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const photo = newPhoto(formData, who.viewer.id);
  if ("error" in photo) return { ok: false, message: photo.error, values: form.values };
  const { data: id, error } = await who.supabase.rpc("open_ticket", {
    p_unit_id: kind === "unit" ? placeId : null,
    p_bed_id: kind === "bed" ? placeId : null,
    p_title: title,
    p_description: description,
    p_blocking: blocking,
    p_asset_id: assetId,
    p_asset_condition: assetId ? optionalCondition(formData) : null,
    p_photos: photo.photos,
  });
  if (error || !isUuid(id)) return { ok: false, message: dbMessage(error ?? {}), values: form.values };
  redirect(`/admin/maintenance/${id}`);
}

/** A tenant reports a problem at the place of their active lease. */
export async function openMyTicketAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const leaseId = form.id("lease_id", { required: "Choose the place." });
  const title = form.text("title", { required: "Say in a few words what is wrong.", max: 200 });
  const description = form.text("description", { max: 2000, multiline: true });
  if (title !== "" && title.length < 3) form.errors.title = "Say in a few words what is wrong.";
  if (!form.ok || !leaseId) return form.failed("Nothing was sent. Fix the marked fields and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const photo = newPhoto(formData, who.viewer.id);
  if ("error" in photo) return { ok: false, message: photo.error, values: form.values };
  const { data: id, error } = await who.supabase.rpc("open_my_ticket", { p_lease_id: leaseId, p_title: title, p_description: description, p_photos: photo.photos });
  if (error || !isUuid(id)) return { ok: false, message: dbMessage(error ?? {}, "Nothing was sent. Try again."), values: form.values };

  // The office and the caretakers of the property are told. The message carries no personal details.
  const message = { kind: "ticket.opened", title: "A tenant reported a problem", body: title, link: `/admin/maintenance/${id}`, dedupeKey: `ticket:${id}:opened` };
  let saved = await tellOffice(message);
  if (privilegedConfigured()) {
    try {
      const [row] = await privilegedSql().query<{ property_id: string }>("select property_id from rentals.maintenance_tickets where id = $1", [id]);
      for (const userId of row ? await caretakersOf(row.property_id) : []) saved = (await tell({ userId, ...message })) || saved;
    } catch {
      // The ticket is saved; only the message could not be written.
    }
  }
  refresh();
  return { ok: true, message: saved ? "Sent. Our staff have been told." : "Saved. Our staff could not be notified from this site, so please also tell the office." };
}

export async function cancelMyTicketAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The ticket is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was changed. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("cancel_my_ticket", { p_ticket_id: id });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
  refresh();
  return { ok: true, message: "The ticket was cancelled." };
}

export async function startTicketAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The ticket is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was changed. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("start_ticket", { p_ticket_id: id });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
  refresh();
  return { ok: true, message: "Marked as being worked on." };
}

/** Rule 10: the blocking flag. */
export async function setTicketBlockingAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The ticket is missing. Reload the page." });
  const blocking = form.choice("blocking", ["yes", "no"] as const);
  if (!form.ok || !id || !blocking) return form.failed("Nothing was changed. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("set_ticket_blocking", { p_ticket_id: id, p_blocking: blocking === "yes" });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
  refresh();
  return {
    ok: true,
    message:
      blocking === "yes"
        ? "Marked as blocking. If the place is vacant it is now under Maintenance and is not offered for rent."
        : "No longer blocking. If this was the last blocking ticket, the place is available again.",
  };
}

export async function addTicketPhotoAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The ticket is missing. Reload the page." });
  if (!form.ok || !id) return form.failed("Nothing was added. Reload the page and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const photo = newPhoto(formData, who.viewer.id);
  if ("error" in photo) return { ok: false, message: photo.error };
  if (photo.photos.length === 0) return { ok: false, message: "Choose a photo first." };
  const { error } = await who.supabase.rpc("add_ticket_photos", { p_ticket_id: id, p_photos: photo.photos });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was added. Try again.") };
  refresh();
  return { ok: true, message: "Photo added." };
}

/** Tells the tenant who reported a ticket, when a tenant did. */
async function tellReporter(ticket: { id: string; lease_id: string | null; reported_by: string | null; title: string }, outcome: "resolved" | "cancelled", note: string): Promise<boolean | null> {
  if (!ticket.lease_id || !ticket.reported_by) return null;
  return tell({
    userId: ticket.reported_by,
    kind: `ticket.${outcome}`,
    title: outcome === "resolved" ? "Your ticket was resolved" : "Your ticket was closed",
    body: `${ticket.title}${note ? `: ${note}` : ""}`.slice(0, 500),
    link: "/account/tickets",
    dedupeKey: `ticket:${ticket.id}:${outcome}`,
  });
}

export async function resolveTicketAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The ticket is missing. Reload the page." });
  const note = form.text("note", { max: 2000, multiline: true });
  let cost: number | null = null;
  if (formData.has("cost")) {
    const typed = form.text("cost", { max: 20 });
    if (typed !== "") {
      cost = pesosToCentavos(typed);
      if (cost === null) form.errors.cost = "Enter an amount in pesos, for example 1500 or 1,500.50.";
    }
  }
  if (!form.ok || !id) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: ticket } = await who.supabase.from("maintenance_tickets").select("id, lease_id, reported_by, title, asset_id").eq("id", id).maybeSingle();
  const { error } = await who.supabase.rpc("resolve_ticket", {
    p_ticket_id: id,
    p_note: note,
    p_cost_centavos: cost,
    p_asset_condition: ticket?.asset_id ? optionalCondition(formData) : null,
  });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  const told = ticket ? await tellReporter(ticket, "resolved", note) : null;
  refresh();
  return { ok: true, message: told === false ? `Resolved. ${NOT_TOLD}` : told ? "Resolved. The tenant was told." : "Resolved." };
}

export async function cancelTicketAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The ticket is missing. Reload the page." });
  const reason = form.text("reason", { required: "Give a reason.", max: 2000 });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Give a reason.";
  if (!form.ok || !id) return form.failed();
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: ticket } = await who.supabase.from("maintenance_tickets").select("id, lease_id, reported_by, title").eq("id", id).maybeSingle();
  const { error } = await who.supabase.rpc("cancel_ticket", { p_ticket_id: id, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  const told = ticket ? await tellReporter(ticket, "cancelled", reason) : null;
  refresh();
  return { ok: true, message: told === false ? `Cancelled. ${NOT_TOLD}` : told ? "Cancelled. The tenant was told." : "Cancelled." };
}

/** The cost of a ticket: office staff, also after it is resolved. */
export async function setTicketCostAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id", { required: "The ticket is missing. Reload the page." });
  const typed = form.text("cost", { required: "Enter the cost, or 0 for none.", max: 20 });
  const cost = typed === "" ? null : pesosToCentavos(typed);
  if (typed !== "" && cost === null) form.errors.cost = "Enter an amount in pesos, for example 1500 or 1,500.50.";
  if (!form.ok || !id || cost === null) return form.failed();
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("set_ticket_cost", { p_ticket_id: id, p_cost_centavos: cost });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: "Cost saved. The change is in the audit log." };
}
