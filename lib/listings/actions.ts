"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { getViewer } from "@/lib/auth/session";
import { supabaseConfigured } from "@/lib/env";
import { isUuid } from "@/lib/inventory/ids";
import { createClient } from "@/lib/supabase/server";
import { getListing } from "./queries";

/** Save or remove a listing from the signed-in person's favorites. Their own rows only (Row Level Security). */
export async function favoriteAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const listingId = formData.get("listing_id");
  const save = formData.get("save") === "true";
  if (!isUuid(listingId)) return { ok: false, message: "That listing could not be found." };
  if (!supabaseConfigured()) return { ok: false, message: "Saving is not set up on this site yet." };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, message: "Sign in to save places." };
  const supabase = await createClient();

  if (!save) {
    // The listing may no longer be on show, so remove by either id.
    const { error } = await supabase.from("favorites").delete().or(`unit_id.eq.${listingId},bed_id.eq.${listingId}`);
    if (error) return { ok: false, message: "It was not removed. Try again." };
    refresh();
    return { ok: true, message: "Removed from your saved places." };
  }

  // Only something on show can be saved; this also tells a unit from a bed.
  const listing = await getListing(listingId);
  if (!listing.ok) return { ok: false, message: "It was not saved. Try again." };
  if (!listing.data) return { ok: false, message: "This place is no longer listed, so it cannot be saved." };
  const { error } = await supabase
    .from("favorites")
    .insert(listing.data.kind === "bed" ? { bed_id: listingId } : { unit_id: listingId });
  // Saving twice is not an error for the person.
  if (error && error.code !== "23505") return { ok: false, message: "It was not saved. Try again." };
  refresh();
  return { ok: true, message: "Saved. Find it under Saved places." };
}
