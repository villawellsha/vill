import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay } from "@/lib/dates";
import { LEASE_REQUEST_TYPE_LABELS, LEASE_STATUSES, LEASE_STATUS_LABELS } from "@/lib/leases/constants";
import { listPlaces, placeLabel } from "@/lib/leads/queries";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Leases" };

async function Leases() {
  await requireAccess("/admin/leases");
  const supabase = await createClient();
  const [{ data: leases, error }, { data: tenants }, { data: requests }, places] = await Promise.all([
    supabase
      .from("leases")
      .select("id, unit_id, bed_id, status, tenant_id, start_date, end_date, monthly_rent_centavos, notice_date, created_at")
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("tenants").select("id, legal_name").limit(2000),
    supabase.from("lease_requests").select("id, lease_id, type, requested_date, created_at").eq("status", "pending").order("created_at"),
    listPlaces(supabase),
  ]);
  if (error || !leases) return <Notice tone="error">The leases could not be loaded. Reload the page to try again.</Notice>;
  const tenantName = new Map((tenants ?? []).map((tenant) => [tenant.id, tenant.legal_name || "Unnamed tenant"]));
  const leaseById = new Map(leases.map((lease) => [lease.id, lease]));
  const nameOf = (tenantId: string | null) => (tenantId ? (tenantName.get(tenantId) ?? "Unnamed tenant") : "No tenant set");

  return (
    <div className="space-y-8">
      <p className="text-sm text-muted">A lease starts as a draft when an application is approved. Open it to set the terms and activate it.</p>

      {requests && requests.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-medium">Requests waiting for an answer</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {requests.map((request) => {
              const lease = leaseById.get(request.lease_id);
              return (
                <li key={request.id} className="px-4 py-3">
                  <Link href={`/admin/leases/${request.lease_id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                    {LEASE_REQUEST_TYPE_LABELS[request.type]}: {nameOf(lease?.tenant_id ?? null)}
                  </Link>
                  <p className="text-sm">Asks for {formatManilaDay(request.requested_date)} as the last day.</p>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Leases</h2>
        {leases.length === 0 ? (
          <EmptyState title="No leases yet">Approve an application under Applications and holds to make the first draft lease.</EmptyState>
        ) : (
          LEASE_STATUSES.map((status) => {
            const rows = leases.filter((lease) => lease.status === status);
            return (
              <details key={status} open={(status === "draft" || status === "active") && rows.length > 0} className="rounded-lg border border-line bg-paper">
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 font-medium">
                  <span>{LEASE_STATUS_LABELS[status]}</span>
                  <span className="rounded-full border border-line bg-wash px-2 py-0.5 text-xs text-muted">{rows.length}</span>
                </summary>
                {rows.length === 0 ? (
                  <p className="border-t border-line px-4 py-3 text-sm text-muted">None.</p>
                ) : (
                  <ul className="divide-y divide-line border-t border-line">
                    {rows.map((lease) => (
                      <li key={lease.id} className="px-4 py-3">
                        <Link href={`/admin/leases/${lease.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                          {nameOf(lease.tenant_id)}
                        </Link>
                        <p className="text-sm">{placeLabel(places, lease)}</p>
                        <p className="text-xs text-muted">
                          {lease.start_date && lease.end_date ? `${formatManilaDay(lease.start_date)} to ${formatManilaDay(lease.end_date)}` : "Dates not set"}
                          {lease.monthly_rent_centavos ? ` · ${formatPesos(lease.monthly_rent_centavos)} a month` : ""}
                          {lease.notice_date && status === "active" ? " · notice given" : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            );
          })
        )}
      </section>
    </div>
  );
}

export default function LeasesPage() {
  return (
    <>
      <PageHeading title="Leases" lead="Draft, active and past leases, and tenants' requests." />
      <Suspense fallback={<Loading label="Loading leases…" />}>
        <Leases />
      </Suspense>
    </>
  );
}
