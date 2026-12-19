import "server-only";

import { listPlaces, placeLabel } from "@/lib/leads/queries";
import type { ServerSupabase } from "@/lib/supabase/server";

export type LeaseLabel = { tenant: string; place: string };

/**
 * Who and where, for each lease in a finance list. Reads as the signed-in
 * person; office staff are the only ones who get an answer for every lease.
 */
export async function leaseLabels(supabase: ServerSupabase, leaseIds: readonly (string | null)[]): Promise<(leaseId: string | null) => LeaseLabel> {
  const wanted = [...new Set(leaseIds.filter((id): id is string => id !== null))];
  const none: LeaseLabel = { tenant: "No lease", place: "" };
  if (wanted.length === 0) return () => none;
  const [{ data: leases }, places] = await Promise.all([
    supabase.from("leases").select("id, tenant_id, unit_id, bed_id").in("id", wanted),
    listPlaces(supabase),
  ]);
  const tenantIds = [...new Set((leases ?? []).map((lease) => lease.tenant_id).filter((id): id is string => id !== null))];
  const { data: tenants } = tenantIds.length > 0 ? await supabase.from("tenants").select("id, legal_name").in("id", tenantIds) : { data: [] };
  const tenantName = new Map((tenants ?? []).map((tenant) => [tenant.id, tenant.legal_name || "Unnamed tenant"]));
  const labels = new Map(
    (leases ?? []).map((lease) => [
      lease.id,
      { tenant: lease.tenant_id ? (tenantName.get(lease.tenant_id) ?? "Unnamed tenant") : "No tenant set", place: placeLabel(places, lease) },
    ]),
  );
  return (leaseId) => (leaseId ? (labels.get(leaseId) ?? none) : none);
}
