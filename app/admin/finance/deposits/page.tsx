import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { FieldsForm } from "@/components/forms/fields-form";
import { Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { OFFLINE_METHODS, PAYMENT_METHOD_LABELS } from "@/lib/billing/constants";
import { refundDepositAction } from "@/lib/checklists/actions";
import { DEPOSIT_TYPE_LABELS, depositHeld } from "@/lib/checklists/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { listPlaces, placeLabel } from "@/lib/leads/queries";
import { LEASE_STATUS_LABELS } from "@/lib/leases/constants";
import { centavosToInput, formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Deposits" };

/** Rule 22: what is held of each security deposit, what was taken from it, and the refund of what remains. */
async function Deposits() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const { data: rows, error } = await supabase.from("deposit_transactions").select("*").order("created_at").limit(5000);
  if (error || !rows) return <Notice tone="error">The deposits could not be loaded. Reload the page to try again.</Notice>;
  if (rows.length === 0) return <EmptyState title="No deposit yet">A deposit appears here once a payment is applied to the deposit charge of a lease.</EmptyState>;
  const leaseIds = [...new Set(rows.map((row) => row.lease_id))];
  const [{ data: leases }, { data: movedOut }, places] = await Promise.all([
    supabase.from("leases").select("id, tenant_id, unit_id, bed_id, status").in("id", leaseIds),
    supabase.from("inspections").select("lease_id").in("lease_id", leaseIds).eq("kind", "move_out").eq("status", "completed"),
    listPlaces(supabase),
  ]);
  const tenantIds = [...new Set((leases ?? []).map((lease) => lease.tenant_id).filter((value): value is string => value !== null))];
  const { data: tenants } = tenantIds.length > 0 ? await supabase.from("tenants").select("id, legal_name").in("id", tenantIds) : { data: [] };
  const nameOf = new Map((tenants ?? []).map((tenant) => [tenant.id, tenant.legal_name]));
  const settled = new Set((movedOut ?? []).map((row) => row.lease_id));
  const groups = (leases ?? [])
    .map((lease) => {
      const mine = rows.filter((row) => row.lease_id === lease.id);
      return { lease, rows: mine, held: depositHeld(mine), due: settled.has(lease.id) };
    })
    // Refunds that are due come first, then deposits still held, then the rest.
    .sort((a, b) => Number(b.due && b.held > 0) - Number(a.due && a.held > 0) || b.held - a.held);
  const total = groups.reduce((sum, group) => sum + Math.max(0, group.held), 0);

  return (
    <div className="space-y-4">
      <p className="text-sm">
        Deposits held now, all leases: <span className="font-medium">{formatPesos(total)}</span>
      </p>
      {groups.map(({ lease, rows: mine, held, due }) => (
        <Card key={lease.id} className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="font-medium">
              {(lease.tenant_id && nameOf.get(lease.tenant_id)) || "Tenant"} · {placeLabel(places, lease)}
            </h2>
            <p className="font-medium tabular-nums">Held: {formatPesos(Math.max(0, held))}</p>
          </div>
          <p className="text-sm text-muted">
            Lease {LEASE_STATUS_LABELS[lease.status].toLowerCase()}
            {due ? (held > 0 ? " · move-out checklist completed: this amount is to be returned to the tenant" : " · settled") : " · held until the move-out checklist is completed"}
          </p>
          <Link href={`/admin/leases/${lease.id}`} className="inline-flex min-h-11 items-center text-sm text-brand underline underline-offset-2">
            Open the lease
          </Link>
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm text-brand">What happened to this deposit</summary>
            <ul className="divide-y divide-line rounded-lg border border-line text-sm">
              {mine.map((row) => (
                <li key={row.id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2">
                  <span>
                    {DEPOSIT_TYPE_LABELS[row.type]}
                    {row.reason ? `: ${row.reason}` : ""}
                    {row.method ? ` · ${PAYMENT_METHOD_LABELS[row.method]}` : ""}
                    {row.reference ? ` · ref ${row.reference}` : ""}
                    <span className="text-muted"> · {formatManilaDateTime(row.created_at)}</span>
                  </span>
                  <span className="tabular-nums">
                    {row.type === "received" ? "" : "− "}
                    {formatPesos(row.amount_centavos)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
          {due && held > 0 ? (
            <Fold title="Record the refund">
              <p className="mb-3 text-sm">Record this after the money has been handed back. Nothing is sent from here.</p>
              <FieldsForm
                action={refundDepositAction}
                fields={[
                  { name: "amount", label: "Amount handed back (₱)", kind: "money" },
                  { name: "method", label: "How it was handed back", kind: "select", options: OFFLINE_METHODS.map((method) => ({ value: method, label: PAYMENT_METHOD_LABELS[method] })) },
                  { name: "reference", label: "Reference number", kind: "text", maxLength: 100, optional: true },
                  { name: "note", label: "Note", kind: "text", maxLength: 400, optional: true },
                ]}
                values={{ amount: centavosToInput(held), method: "cash" }}
                hidden={{ lease_id: lease.id }}
                submitLabel="Record refund"
                idPrefix={`refund-${lease.id}`}
                kind="secondary"
              />
            </Fold>
          ) : null}
        </Card>
      ))}
    </div>
  );
}

export default function DepositsPage() {
  return (
    <>
      <PageHeading title="Deposits" lead="Security deposits held, what was deducted at move-out, and refunds. A deposit is settled when the move-out checklist is completed." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading the deposits…" />}>
        <Deposits />
      </Suspense>
    </>
  );
}
