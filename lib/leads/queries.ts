import "server-only";

import type { ServerSupabase } from "@/lib/supabase/server";

export type Place = { value: string; label: string; unitId: string | null; bedId: string | null; propertyId: string };

/**
 * Every place that can be rented, as the back office names it: a unit rented
 * whole, or a bed (rule 1). Reads as the signed-in person, so Row Level
 * Security decides what is in the list.
 */
export async function listPlaces(supabase: ServerSupabase): Promise<Place[]> {
  const [{ data: units }, { data: beds }] = await Promise.all([
    supabase.from("units").select("id, property_id, code, name, rent_mode").order("code"),
    supabase.from("beds").select("id, unit_id, code, label").order("code"),
  ]);
  const places: Place[] = [];
  const unitById = new Map((units ?? []).map((unit) => [unit.id, unit]));
  for (const unit of units ?? []) {
    if (unit.rent_mode === "whole") {
      places.push({ value: `unit:${unit.id}`, label: `${unit.code} · ${unit.name}`, unitId: unit.id, bedId: null, propertyId: unit.property_id });
    }
  }
  for (const bed of beds ?? []) {
    const unit = unitById.get(bed.unit_id);
    if (!unit) continue;
    places.push({ value: `bed:${bed.id}`, label: `${unit.code} · ${unit.name} · bed ${bed.code}`, unitId: null, bedId: bed.id, propertyId: unit.property_id });
  }
  return places;
}

export function placeLabel(places: readonly Place[], row: { unit_id: string | null; bed_id: string | null }): string {
  const found = places.find((place) => (row.bed_id ? place.bedId === row.bed_id : row.unit_id ? place.unitId === row.unit_id : false));
  return found ? found.label : row.unit_id || row.bed_id ? "A place no longer in the inventory" : "No particular place";
}

export type OfficePerson = { id: string; label: string };

/** Office staff (staff and admin), for "assigned to" and "shown by" lists. */
export async function listOfficeStaff(supabase: ServerSupabase): Promise<OfficePerson[]> {
  const { data } = await supabase.from("profiles").select("id, full_name, email").in("role", ["staff", "admin"]).order("full_name");
  return (data ?? []).map((person) => ({ id: person.id, label: person.full_name || person.email || "Unnamed staff member" }));
}
