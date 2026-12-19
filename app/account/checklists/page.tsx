import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { placeTitles } from "@/lib/bookings/queries";
import { DEPOSIT_TYPE_LABELS, INSPECTION_KIND_LABELS, depositHeld } from "@/lib/checklists/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My checklists" };

async function MyChecklists() {
  await requireAccess("/account/checklists");
  const supabase = await createClient();
  const empty = <EmptyState title="No checklist yet">When you move in, our staff go through the place with you and fill in a checklist. It appears here for you to read and acknowledge.</EmptyState>;
  // Only this person's own leases, also for someone whose role could read everyone's.
  const { data: tenantId } = await supabase.rpc("my_tenant_id");
  if (!tenantId) return empty;
  const { data: leases } = await supabase.from("leases").select("id, unit_id, bed_id").eq("tenant_id", tenantId).in("status", ["active", "ended"]);
  const leaseIds = (leases ?? []).map((lease) => lease.id);
  if (leaseIds.length === 0) return empty;
  const [{ data: rows, error }, { data: deposits }, title] = await Promise.all([
    supabase.from("inspections").select("id, lease_id, kind, completed_at, tenant_acknowledged_at").in("lease_id", leaseIds).eq("status", "completed").order("completed_at", { ascending: false }),
    supabase.from("deposit_transactions").select("id, lease_id, type, amount_centavos, reason, created_at").in("lease_id", leaseIds).order("created_at"),
    placeTitles(supabase, leases ?? []),
  ]);
  if (error || !rows) return <Notice tone="error">Your checklists could not be loaded. Reload the page to try again.</Notice>;
  const leaseById = new Map((leases ?? []).map((lease) => [lease.id, lease]));

  return (
    <div className="space-y-6">
      {rows.length === 0 ? (
        empty
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
          {rows.map((row) => {
            const lease = leaseById.get(row.lease_id);
            return (
              <li key={row.id} className="px-4 py-3 text-sm">
                <Link href={`/account/checklists/${row.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                  {INSPECTION_KIND_LABELS[row.kind]}
                  {lease ? ` · ${title(lease)}` : ""}
                </Link>
                <p className={row.tenant_acknowledged_at ? "text-muted" : "font-medium"}>
                  {row.tenant_acknowledged_at ? `You acknowledged it ${formatManilaDateTime(row.tenant_acknowledged_at)}` : "Waiting for you to read and acknowledge it"}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {(deposits ?? []).length > 0 ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Your security deposit</h2>
          <p className="text-sm">
            Held now: <span className="font-medium">{formatPesos(Math.max(0, depositHeld(deposits ?? [])))}</span>
          </p>
          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
            {(deposits ?? []).map((row) => (
              <li key={row.id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2">
                <span>
                  {DEPOSIT_TYPE_LABELS[row.type]}
                  {row.reason ? `: ${row.reason}` : ""}
                  <span className="text-muted"> · {formatManilaDateTime(row.created_at)}</span>
                </span>
                <span className="tabular-nums">
                  {row.type === "received" ? "" : "− "}
                  {formatPesos(row.amount_centavos)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

export default function MyChecklistsPage() {
  return (
    <>
      <PageHeading title="My checklists" lead="The condition of your place when you moved in and when you moved out, and what happened to your deposit." />
      <Suspense fallback={<Loading label="Loading your checklists…" />}>
        <MyChecklists />
      </Suspense>
    </>
  );
}
