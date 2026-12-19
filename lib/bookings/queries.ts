import "server-only";

import type { ServerSupabase } from "@/lib/supabase/server";

type PlaceRef = { unit_id: string | null; bed_id: string | null };

const key = (row: PlaceRef) => `${row.unit_id ?? ""}:${row.bed_id ?? ""}`;

/**
 * Names of the places in these rows, for the person they concern. A tenant
 * cannot read units and beds directly, so the database answers for the
 * places of their own applications, reservations and leases only.
 */
export async function placeTitles(supabase: ServerSupabase, rows: readonly PlaceRef[]): Promise<(row: PlaceRef) => string> {
  const wanted = new Map(rows.map((row) => [key(row), row]));
  const found = new Map<string, string>();
  await Promise.all(
    [...wanted].map(async ([id, row]) => {
      const { data } = await supabase.rpc("place_title", { p_unit_id: row.unit_id, p_bed_id: row.bed_id });
      if (data) found.set(id, data);
    }),
  );
  return (row) => found.get(key(row)) ?? "A place no longer in the inventory";
}

/** Names of people, for office staff. Row Level Security decides who is in the answer. */
export async function profileNames(supabase: ServerSupabase, ids: readonly (string | null)[]): Promise<Map<string, { name: string; email: string | null; mobile: string | null }>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const { data } = await supabase.from("profiles").select("id, full_name, email, mobile").in("id", wanted);
  return new Map((data ?? []).map((person) => [person.id, { name: person.full_name || person.email || "Unnamed person", email: person.email, mobile: person.mobile }]));
}
