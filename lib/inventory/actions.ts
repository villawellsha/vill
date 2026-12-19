"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/auth/form-state";
import { getViewer } from "@/lib/auth/session";
import { supabaseConfigured } from "@/lib/env";
import { BUCKETS } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";
import { MANUAL_STATUSES, STATUS_LABELS } from "./constants";
import { dbMessage } from "./errors";
import {
  BED_FIELDS,
  OWNER_FIELDS,
  PROPERTY_FIELDS,
  UNIT_FIELDS,
  checkProperty,
  checkTerms,
  checkUnit,
  parseFields,
  termColumns,
  type FieldSpec,
  type ParsedValue,
} from "./forms";
import { isMediaPath } from "./media";

/**
 * Back-office inventory actions. Each one runs as the signed-in person, so
 * Row Level Security and the rule triggers are what allow or refuse it; the
 * role check here only gives a plain message sooner.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(formData: FormData, name: string): string | null {
  const value = formData.get(name);
  return typeof value === "string" && UUID.test(value) ? value : null;
}

async function office(): Promise<{ ok: true; supabase: Awaited<ReturnType<typeof createClient>> } | { ok: false; message: string }> {
  if (!supabaseConfigured()) return { ok: false, message: "The database is not set up on this site yet. Nothing was saved." };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: "Your session has ended. Sign in again." };
  if (viewer.role !== "staff" && viewer.role !== "admin") return { ok: false, message: "Your role does not allow this." };
  return { ok: true, supabase: await createClient() };
}

type Parsed = { data: Record<string, ParsedValue>; values: Record<string, string> };

/** Parse, run the cross-field checks, or hand back the form with messages. */
function read(
  specs: readonly FieldSpec[],
  formData: FormData,
  check?: (data: Record<string, ParsedValue>) => Record<string, string>,
): { ok: true; parsed: Parsed } | { ok: false; state: FormState } {
  const parsed = parseFields(specs, formData);
  const failed = (errors: Record<string, string>): { ok: false; state: FormState } => ({
    ok: false,
    state: { ok: false, message: "Nothing was saved. Fix the marked fields and save again.", errors, values: parsed.values },
  });
  if (!parsed.ok) return failed(parsed.errors);
  const crossErrors = check?.(parsed.data) ?? {};
  if (Object.keys(crossErrors).length > 0) return failed(crossErrors);
  return { ok: true, parsed };
}

// ---------------------------------------------------------------------------
// Owners
// ---------------------------------------------------------------------------

export async function saveOwnerAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const input = read(OWNER_FIELDS, formData);
  if (!input.ok) return input.state;
  const { data, values } = input.parsed;
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message, values };

  const row = { name: data.name as string, contact: data.contact as string, notes: data.notes as string };
  const ownerId = id(formData, "id");
  const { error } = ownerId
    ? await who.supabase.from("owners").update(row).eq("id", ownerId)
    : await who.supabase.from("owners").insert(row);
  if (error) return { ok: false, message: dbMessage(error), values };
  refresh();
  return { ok: true, message: ownerId ? "Owner saved." : `Added ${row.name}.` };
}

export async function deleteOwnerAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const ownerId = id(formData, "id");
  if (!ownerId) return { ok: false, message: "That owner could not be found." };
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message };
  const { data, error } = await who.supabase.from("owners").delete().eq("id", ownerId).select("id");
  if (error) return { ok: false, message: dbMessage(error, "The owner was not deleted. Try again.") };
  if (!data || data.length === 0) return { ok: false, message: "Only an admin can delete an owner." };
  refresh();
  return { ok: true, message: "Owner deleted." };
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export async function savePropertyAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const input = read(PROPERTY_FIELDS, formData, checkProperty);
  if (!input.ok) return input.state;
  const { data, values } = input.parsed;
  const ownerId = data.owner_id ? String(data.owner_id) : null;
  if (ownerId && !UUID.test(ownerId)) {
    return { ok: false, message: "Nothing was saved. Fix the marked fields and save again.", errors: { owner_id: "Choose an owner from the list." }, values };
  }
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message, values };

  const row = {
    name: data.name as string,
    kind: data.kind as "residential" | "commercial" | "mixed",
    owner_id: ownerId,
    area: data.area as string,
    address: data.address as string,
    latitude: data.latitude as number | null,
    longitude: data.longitude as number | null,
    house_rules: data.house_rules as string,
    internal_notes: data.internal_notes as string,
  };
  const propertyId = id(formData, "id");
  if (propertyId) {
    const { error } = await who.supabase.from("properties").update(row).eq("id", propertyId);
    if (error) return { ok: false, message: dbMessage(error), values };
    refresh();
    return { ok: true, message: "Property saved." };
  }
  const { data: made, error } = await who.supabase.from("properties").insert(row).select("id").single();
  if (error || !made) return { ok: false, message: dbMessage(error ?? {}), values };
  redirect(`/admin/inventory/properties/${made.id}`);
}

export async function deletePropertyAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const propertyId = id(formData, "id");
  if (!propertyId) return { ok: false, message: "That property could not be found." };
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("delete_property", { p_property_id: propertyId });
  if (error) return { ok: false, message: dbMessage(error, "The property was not deleted. Try again.") };
  redirect("/admin/inventory");
}

// ---------------------------------------------------------------------------
// Units and beds
// ---------------------------------------------------------------------------

export async function saveUnitAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const input = read(UNIT_FIELDS, formData, checkUnit);
  if (!input.ok) return input.state;
  const { data, values } = input.parsed;
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message, values };

  const row = {
    code: data.code as string,
    name: data.name as string,
    type: data.type as "house" | "apartment" | "room" | "commercial",
    rent_mode: data.rent_mode as "whole" | "by_bed",
    floor_area_sqm: data.floor_area_sqm as number | null,
    capacity: data.capacity as number | null,
    description: data.description as string,
    inclusions: data.inclusions as string,
    ...termColumns(data),
  };
  const unitId = id(formData, "id");
  if (unitId) {
    const { error } = await who.supabase.from("units").update(row).eq("id", unitId);
    if (error) return { ok: false, message: dbMessage(error), values };
    refresh();
    return { ok: true, message: "Unit saved. A change to rent or fees applies to new leases and bookings only, and is in the audit log." };
  }
  const propertyId = id(formData, "property_id");
  if (!propertyId) return { ok: false, message: "That property could not be found.", values };
  const { data: made, error } = await who.supabase.from("units").insert({ ...row, property_id: propertyId }).select("id").single();
  if (error || !made) return { ok: false, message: dbMessage(error ?? {}), values };
  redirect(`/admin/inventory/units/${made.id}`);
}

export async function saveBedAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const input = read(BED_FIELDS, formData, checkTerms);
  if (!input.ok) return input.state;
  const { data, values } = input.parsed;
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message, values };

  const row = { code: data.code as string, label: data.label as string, ...termColumns(data) };
  const bedId = id(formData, "id");
  if (bedId) {
    const { error } = await who.supabase.from("beds").update(row).eq("id", bedId);
    if (error) return { ok: false, message: dbMessage(error), values };
    refresh();
    return { ok: true, message: "Bed saved. A change to rent or fees applies to new leases and bookings only, and is in the audit log." };
  }
  const unitId = id(formData, "unit_id");
  if (!unitId) return { ok: false, message: "That unit could not be found.", values };
  const { data: made, error } = await who.supabase.from("beds").insert({ ...row, unit_id: unitId }).select("id").single();
  if (error || !made) return { ok: false, message: dbMessage(error ?? {}), values };
  redirect(`/admin/inventory/beds/${made.id}`);
}

/** Rule 12 is checked by the database: no listing without a photo, a rent and a description. */
export async function setPublishedAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const kind = formData.get("kind") === "bed" ? "beds" : "units";
  const targetId = id(formData, "id");
  const published = formData.get("published") === "true";
  if (!targetId) return { ok: false, message: "That listing could not be found." };
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.from(kind).update({ published }).eq("id", targetId);
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
  refresh();
  return {
    ok: true,
    message: published
      ? "Published. It shows on the public site while its status is Available, or On notice with a date."
      : "Unpublished. It no longer shows on the public site.",
  };
}

// ---------------------------------------------------------------------------
// Status by hand (rules 3 and 5), and deleting (rule 12). The database
// functions and triggers are what enforce them.
// ---------------------------------------------------------------------------

export async function setStatusAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const kind = formData.get("kind") === "bed" ? "bed" : "unit";
  const targetId = id(formData, "id");
  const status = String(formData.get("status") ?? "");
  const reason = String(formData.get("reason") ?? "");
  const values = { status, reason };
  if (!targetId) return { ok: false, message: "That unit or bed could not be found.", values };
  const errors: Record<string, string> = {};
  if (!(MANUAL_STATUSES as readonly string[]).includes(status)) errors.status = "Choose a status.";
  if (reason.trim().length < 3) errors.reason = "Give a reason for the change.";
  else if (reason.trim().length > 500) errors.reason = "Keep the reason to 500 characters or fewer.";
  if (Object.keys(errors).length > 0) return { ok: false, message: "Nothing was changed.", errors, values };

  const who = await office();
  if (!who.ok) return { ok: false, message: who.message, values };
  const { error } = await who.supabase.rpc("set_status", {
    p_unit_id: kind === "unit" ? targetId : null,
    p_bed_id: kind === "bed" ? targetId : null,
    p_status: status,
    p_reason: reason,
  });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again."), values };
  refresh();
  return { ok: true, message: `Status set to ${STATUS_LABELS[status as keyof typeof STATUS_LABELS]}. It is in the status log and the audit log.` };
}

export async function deleteInventoryAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const kind = formData.get("kind") === "bed" ? "beds" : "units";
  const targetId = id(formData, "id");
  const back = String(formData.get("back") ?? "");
  if (!targetId) return { ok: false, message: "That unit or bed could not be found." };
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message };
  const { data: files } = await who.supabase
    .from("unit_media")
    .select("path, thumb_path")
    .eq(kind === "units" ? "unit_id" : "bed_id", targetId);
  const { data: gone, error } = await who.supabase.from(kind).delete().eq("id", targetId).select("id");
  if (error) return { ok: false, message: dbMessage(error, "Nothing was deleted. Try again.") };
  if (!gone || gone.length === 0) return { ok: false, message: "Nothing was deleted: it may already be gone." };
  const names = (files ?? []).flatMap((row) => [row.path, ...(row.thumb_path ? [row.thumb_path] : [])]);
  if (names.length > 0) await who.supabase.storage.from(BUCKETS.public).remove(names);
  redirect(/^\/admin\/inventory\/(properties|units)\/[0-9a-f-]{36}$/.test(back) ? back : "/admin/inventory");
}

// ---------------------------------------------------------------------------
// Photos. The file is uploaded from the browser straight to the public
// bucket (the storage policy lets office staff write); these actions keep
// the list of photos.
// ---------------------------------------------------------------------------

export async function addPhotoAction(input: {
  kind: "unit" | "bed";
  id: string;
  path: string;
  thumbPath: string | null;
  caption: string;
}): Promise<FormState> {
  if (!UUID.test(input.id) || !isMediaPath(input.path, "photos") || (input.thumbPath !== null && !isMediaPath(input.thumbPath, "thumbs"))) {
    return { ok: false, message: "That photo could not be added. Try again." };
  }
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.from("unit_media").insert({
    ...(input.kind === "unit" ? { unit_id: input.id } : { bed_id: input.id }),
    path: input.path,
    thumb_path: input.thumbPath,
    caption: input.caption.trim().slice(0, 200),
    sort_order: Math.floor(Date.now() / 1000) % 2_000_000_000,
  });
  if (error) {
    // Do not leave a file nobody lists.
    await who.supabase.storage.from(BUCKETS.public).remove([input.path, ...(input.thumbPath ? [input.thumbPath] : [])]);
    return { ok: false, message: dbMessage(error, "The photo was not added. Try again.") };
  }
  refresh();
  return { ok: true, message: "Photo added." };
}

export async function photoAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const photoId = id(formData, "id");
  const intent = formData.get("intent");
  if (!photoId) return { ok: false, message: "That photo could not be found." };
  const who = await office();
  if (!who.ok) return { ok: false, message: who.message };

  if (intent === "cover") {
    const { error } = await who.supabase.from("unit_media").update({ is_cover: true }).eq("id", photoId);
    if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
    refresh();
    return { ok: true, message: "This is now the cover photo." };
  }
  if (intent === "caption") {
    const caption = String(formData.get("caption") ?? "").trim();
    if (caption.length > 200) return { ok: false, message: "Keep the caption to 200 characters or fewer.", values: { caption } };
    const { error } = await who.supabase.from("unit_media").update({ caption }).eq("id", photoId);
    if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again."), values: { caption } };
    refresh();
    return { ok: true, message: "Caption saved." };
  }
  if (intent === "delete") {
    const { data: gone, error } = await who.supabase.from("unit_media").delete().eq("id", photoId).select("path, thumb_path");
    if (error) return { ok: false, message: dbMessage(error, "The photo was not deleted. Try again.") };
    if (!gone || gone.length === 0) return { ok: false, message: "That photo was already deleted." };
    const files = gone.flatMap((row) => [row.path, ...(row.thumb_path ? [row.thumb_path] : [])]);
    const { error: fileError } = await who.supabase.storage.from(BUCKETS.public).remove(files);
    refresh();
    return {
      ok: true,
      message: fileError
        ? "Photo removed from the listing. Its file could not be removed from storage; tell the admin."
        : "Photo deleted. The deletion is in the audit log.",
    };
  }
  return { ok: false, message: "Nothing was changed." };
}
