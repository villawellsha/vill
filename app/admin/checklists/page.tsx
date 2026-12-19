import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { INSPECTION_KIND_LABELS, INSPECTION_STATUS_LABELS } from "@/lib/checklists/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { listPlaces, placeLabel } from "@/lib/leads/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Checklists" };

/** Office staff see every checklist; a caretaker sees those of their properties (Row Level Security). */
async function Checklists() {
  await requireAccess("/admin/checklists");
  const supabase = await createClient();
  const [{ data: rows, error }, places] = await Promise.all([
    supabase.from("inspections").select("id, kind, status, unit_id, bed_id, completed_at, tenant_acknowledged_at, created_at").order("status").order("created_at", { ascending: false }).limit(300),
    listPlaces(supabase),
  ]);
  if (error || !rows) return <Notice tone="error">The checklists could not be loaded. Reload the page to try again.</Notice>;
  if (rows.length === 0) {
    return <EmptyState title="No checklist yet">A move-in checklist is made when a lease is activated. A move-out checklist is started from the lease, or here once a lease is on notice.</EmptyState>;
  }
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {rows.map((row) => (
        <li key={row.id} className="px-4 py-3 text-sm">
          <Link href={`/admin/checklists/${row.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
            {INSPECTION_KIND_LABELS[row.kind]} · {placeLabel(places, row)}
          </Link>
          <p className="text-muted">
            {INSPECTION_STATUS_LABELS[row.status]}
            {row.completed_at ? ` ${formatManilaDateTime(row.completed_at)}` : ` · started ${formatManilaDateTime(row.created_at)}`}
            {row.status === "completed" ? (row.tenant_acknowledged_at ? " · acknowledged by the tenant" : " · not yet acknowledged by the tenant") : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function ChecklistsPage() {
  return (
    <>
      <PageHeading title="Checklists" lead="Move-in and move-out checklists. Each line needs a condition and at least one photo before the checklist can be completed." />
      <Suspense fallback={<Loading label="Loading the checklists…" />}>
        <Checklists />
      </Suspense>
    </>
  );
}
