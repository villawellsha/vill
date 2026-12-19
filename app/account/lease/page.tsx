import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChargesList } from "@/components/charges-list";
import { FieldsForm } from "@/components/forms/fields-form";
import { Facts } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { placeTitles } from "@/lib/bookings/queries";
import { formatManilaDay } from "@/lib/dates";
import { requestLeaseChangeAction } from "@/lib/leases/actions";
import { LEASE_REQUEST_STATUS_LABELS, LEASE_REQUEST_TYPES, LEASE_REQUEST_TYPE_LABELS, LEASE_STATUS_LABELS } from "@/lib/leases/constants";
import { formatPesos } from "@/lib/money";
import { signedUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My lease" };

async function MyLeases() {
  await requireAccess("/account/lease");
  const supabase = await createClient();
  // Only this person's own leases, also for someone whose role could read everyone's.
  // Drafts are the office's working copy and are not shown.
  const { data: tenantId } = await supabase.rpc("my_tenant_id");
  if (!tenantId) {
    return <EmptyState title="No lease yet">When your application is approved and our staff activate your lease, its terms and charges appear here.</EmptyState>;
  }
  const { data: leases, error } = await supabase
    .from("leases")
    .select("id, unit_id, bed_id, status, start_date, end_date, monthly_rent_centavos, due_day, deposit_centavos, advance_centavos, contract_path, notice_date, tenant_id")
    .in("status", ["active", "ended"])
    .eq("tenant_id", tenantId)
    .order("start_date", { ascending: false })
    .limit(20);
  if (error || !leases) return <Notice tone="error">Your lease could not be loaded. Reload the page to try again.</Notice>;
  if (leases.length === 0) {
    return <EmptyState title="No lease yet">When your application is approved and our staff activate your lease, its terms and charges appear here.</EmptyState>;
  }
  const ids = leases.map((lease) => lease.id);
  const [title, { data: charges }, { data: requests }, links] = await Promise.all([
    placeTitles(supabase, leases),
    supabase.from("charges").select("id, lease_id, type, period_start, period_end, amount_centavos, paid_centavos, due_date, status, description, void_reason").in("lease_id", ids).order("due_date").order("created_at"),
    supabase.from("lease_requests").select("id, lease_id, type, requested_date, reason, status, decision_note, created_at").in("lease_id", ids).order("created_at", { ascending: false }),
    Promise.all(leases.map(async (lease) => [lease.id, lease.contract_path ? await signedUrl(supabase, lease.contract_path) : null] as const)),
  ]);
  const contractLink = new Map(links);

  return (
    <div className="space-y-8">
      {leases.map((lease) => {
        const link = contractLink.get(lease.id);
        const mine = (requests ?? []).filter((request) => request.lease_id === lease.id);
        return (
          <section key={lease.id} className="space-y-4">
            <Card className="space-y-3">
              <h2 className="text-lg font-medium">{title(lease)}</h2>
              <Facts
                rows={[
                  ["Status", LEASE_STATUS_LABELS[lease.status]],
                  ["Start date", lease.start_date ? formatManilaDay(lease.start_date) : ""],
                  ["Last day", lease.end_date ? formatManilaDay(lease.end_date) : ""],
                  ["Monthly rent", lease.monthly_rent_centavos === null ? "" : formatPesos(lease.monthly_rent_centavos)],
                  ["Rent due on day", lease.due_day === null ? "" : String(lease.due_day)],
                  ["Security deposit", lease.deposit_centavos === null ? "" : formatPesos(lease.deposit_centavos)],
                  ["Advance rent", lease.advance_centavos === null ? "" : formatPesos(lease.advance_centavos)],
                  ...(lease.notice_date ? ([["Notice given", formatManilaDay(lease.notice_date)]] as [string, string][]) : []),
                  [
                    "Contract",
                    lease.contract_path === null ? (
                      "Not uploaded yet"
                    ) : link ? (
                      <a href={link} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">
                        Open the contract (the link works for 10 minutes)
                      </a>
                    ) : (
                      "It could not be opened just now. Reload the page."
                    ),
                  ],
                ]}
              />
            </Card>

            <div className="space-y-2">
              <h3 className="font-medium">Charges</h3>
              <ChargesList charges={(charges ?? []).filter((charge) => charge.lease_id === lease.id)} />
              <p className="text-sm">
                <Link href="/account/payments" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                  Pay, send a proof of payment, or see your receipts
                </Link>
              </p>
            </div>

            <div className="space-y-3">
              <h3 className="font-medium">Requests</h3>
              {mine.length === 0 ? <p className="text-sm text-muted">You have made no request on this lease.</p> : null}
              {mine.map((request) => (
                <Card key={request.id}>
                  <p className="font-medium">
                    {LEASE_REQUEST_TYPE_LABELS[request.type]}: last day {formatManilaDay(request.requested_date)}
                  </p>
                  <p className="text-sm">{LEASE_REQUEST_STATUS_LABELS[request.status]}</p>
                  {request.decision_note !== "" ? <p className="mt-1 text-sm">Answer from our staff: {request.decision_note}</p> : null}
                </Card>
              ))}
              {lease.status === "active" ? (
                <Card className="space-y-2">
                  <h4 className="font-medium">Ask to stay longer or to move out early</h4>
                  <FieldsForm
                    action={requestLeaseChangeAction}
                    fields={[
                      { name: "type", label: "I am asking for", kind: "select", options: LEASE_REQUEST_TYPES.map((type) => ({ value: type, label: LEASE_REQUEST_TYPE_LABELS[type] })) },
                      { name: "date", label: "The last day I want", kind: "date" },
                      { name: "reason", label: "Reason", kind: "textarea", maxLength: 1000, wide: true, optional: true },
                    ]}
                    values={{ type: "extension" }}
                    hidden={{ lease_id: lease.id }}
                    submitLabel="Send request"
                    pendingLabel="Sending…"
                    idPrefix={`request-${lease.id}`}
                    kind="secondary"
                  />
                  <p className="text-xs text-muted">Our staff answer each request. A fee may apply; if it does, it appears in your charges when the request is approved.</p>
                </Card>
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export default function MyLeasePage() {
  return (
    <>
      <PageHeading title="My lease" lead="Your lease terms, what you are charged, and requests to change the lease." />
      <Suspense fallback={<Loading />}>
        <MyLeases />
      </Suspense>
    </>
  );
}
