import "server-only";

import { supabaseConfigured } from "@/lib/env";
import { isUuid } from "@/lib/inventory/ids";
import { createPublicClient } from "@/lib/supabase/public";
import type { CancellationPolicyRow, ListingAreaRow, ListingRow, MoveInCost, OpenViewingSlot } from "@/lib/supabase/database.types";
import { searchArgs, type SearchFilters } from "./search";

/**
 * Everything the public pages read. All of it goes through the visitor
 * client (lib/supabase/public.ts): uncached, and limited by the database to
 * what rule 4 allows.
 */

export type Loaded<T> = { ok: true; data: T } | { ok: false; reason: "not_configured" | "failed" };

const NOT_CONFIGURED = { ok: false, reason: "not_configured" } as const;
const FAILED = { ok: false, reason: "failed" } as const;

export async function searchListings(filters: SearchFilters, limit = 60): Promise<Loaded<ListingRow[]>> {
  if (!supabaseConfigured()) return NOT_CONFIGURED;
  const supabase = await createPublicClient();
  // A place whose checkout was left unpaid is off the site until that checkout expires; nobody could open its
  // listing to trigger that, so the search does it (SPEC §12.1). It only does what is already due.
  await supabase.rpc("expire_stale");
  const { data, error } = await supabase.rpc("search_listings", searchArgs(filters)).limit(limit);
  return error || !data ? FAILED : { ok: true, data };
}

export async function listAreas(): Promise<Loaded<ListingAreaRow[]>> {
  if (!supabaseConfigured()) return NOT_CONFIGURED;
  const supabase = await createPublicClient();
  const { data, error } = await supabase.from("listing_areas").select("area_slug, area, listing_count").order("area");
  return error || !data ? FAILED : { ok: true, data };
}

export async function getListing(id: string): Promise<Loaded<ListingRow | null>> {
  if (!isUuid(id)) return { ok: true, data: null };
  if (!supabaseConfigured()) return NOT_CONFIGURED;
  const supabase = await createPublicClient();
  const { data, error } = await supabase.from("listings").select("*").eq("listing_id", id).maybeSingle();
  return error ? FAILED : { ok: true, data };
}

export async function getListingsByIds(ids: string[]): Promise<Loaded<ListingRow[]>> {
  const clean = ids.filter(isUuid);
  if (clean.length === 0) return { ok: true, data: [] };
  if (!supabaseConfigured()) return NOT_CONFIGURED;
  const supabase = await createPublicClient();
  const { data, error } = await supabase.from("listings").select("*").in("listing_id", clean);
  return error || !data ? FAILED : { ok: true, data };
}

export type ListingPhoto = { id: string; path: string; thumb_path: string | null; caption: string };

/** A bed's own photos first, then its unit's. */
export async function getListingPhotos(listing: Pick<ListingRow, "unit_id" | "bed_id">): Promise<ListingPhoto[]> {
  if (!supabaseConfigured()) return [];
  const supabase = await createPublicClient();
  const filter = listing.bed_id ? `unit_id.eq.${listing.unit_id},bed_id.eq.${listing.bed_id}` : `unit_id.eq.${listing.unit_id}`;
  const { data } = await supabase
    .from("unit_media")
    .select("id, unit_id, bed_id, path, thumb_path, caption, sort_order, is_cover")
    .or(filter)
    .order("is_cover", { ascending: false })
    .order("sort_order");
  const rows = data ?? [];
  return [...rows.filter((row) => row.bed_id !== null), ...rows.filter((row) => row.bed_id === null)].map((row) => ({
    id: row.id,
    path: row.path,
    thumb_path: row.thumb_path,
    caption: row.caption,
  }));
}

/** Rule 44: computed by the database function, never here and never in the browser. */
export async function getMoveInCost(listing: Pick<ListingRow, "kind" | "unit_id" | "bed_id">): Promise<MoveInCost | null> {
  if (!supabaseConfigured()) return null;
  const supabase = await createPublicClient();
  const { data, error } = await supabase.rpc("move_in_cost", {
    p_unit_id: listing.kind === "unit" ? listing.unit_id : null,
    p_bed_id: listing.kind === "bed" ? listing.bed_id : null,
  });
  return error ? null : data;
}

/** The viewing times still open for a listing. Answered by the database for what a visitor may see. */
export async function getOpenViewingSlots(listingId: string): Promise<Loaded<OpenViewingSlot[]>> {
  if (!isUuid(listingId)) return { ok: true, data: [] };
  if (!supabaseConfigured()) return NOT_CONFIGURED;
  const supabase = await createPublicClient();
  const { data, error } = await supabase.rpc("open_viewing_slots", { p_listing_id: listingId });
  return error || !data ? FAILED : { ok: true, data };
}

/**
 * SPEC §12.1: where the scheduled route runs once a day, expiry of unpaid
 * checkouts is also checked whenever a listing or a checkout is opened, so a
 * place someone did not pay for is back on show without waiting for the run.
 */
export async function expireStale(): Promise<void> {
  if (!supabaseConfigured()) return;
  const supabase = await createPublicClient();
  await supabase.rpc("expire_stale");
}

/** The cancellation policy in force (rule 47), or null when there is none; online booking needs one. */
export async function getActivePolicy(): Promise<Pick<CancellationPolicyRow, "id" | "name" | "tiers"> | null> {
  if (!supabaseConfigured()) return null;
  const supabase = await createPublicClient();
  const { data } = await supabase.from("cancellation_policies").select("id, name, tiers").eq("active", true).maybeSingle();
  return data;
}
