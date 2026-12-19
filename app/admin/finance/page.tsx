import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { chargeLabel } from "@/components/charges-list";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { chargeBalance, chargesOutstanding, isOverdue, paymentUnapplied } from "@/lib/billing/constants";
import { leaseLabels } from "@/lib/billing/queries";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { CHARGE_STATUS_LABELS } from "@/lib/leases/constants";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Finance" };

async function Owed() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const [{ data: charges, error }, { data: payments }] = await Promise.all([
    supabase
      .from("charges")
      .select("id, lease_id, type, description, period_start, period_end, amount_centavos, paid_centavos, due_date, status")
      .in("status", ["unpaid", "partial"])
      .order("due_date")
      .limit(1000),
    supabase.from("payments").select("id, lease_id, amount_centavos, applied_centavos, refunded_centavos, status, created_at").eq("status", "confirmed").not("lease_id", "is", null).order("created_at", { ascending: false }).limit(1000),
  ]);
  if (error || !charges) return <Notice tone="error">The charges could not be loaded. Reload the page to try again.</Notice>;
  const today = manilaDate(new Date());
  const overdue = charges.filter((charge) => isOverdue(charge, today));
  const upcoming = charges.filter((charge) => !isOverdue(charge, today));
  const soon = upcoming.slice(0, 50);
  const unapplied = (payments ?? []).filter((payment) => paymentUnapplied(payment) > 0);
  const label = await leaseLabels(supabase, [...charges.map((charge) => charge.lease_id), ...unapplied.map((payment) => payment.lease_id)]);

  const list = (rows: typeof charges) => (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {rows.map((charge) => {
        const who = label(charge.lease_id);
        return (
          <li key={charge.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <div className="min-w-0">
              <Link href={`/admin/leases/${charge.lease_id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                {who.tenant}
              </Link>
              <p>{chargeLabel(charge)}</p>
              <p className="text-xs text-muted">
                {who.place} · due {formatManilaDay(charge.due_date)} · {CHARGE_STATUS_LABELS[charge.status]}
              </p>
            </div>
            <p className="font-medium tabular-nums">{formatPesos(chargeBalance(charge))}</p>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="space-y-8">
      <Card>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted">Overdue</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatPesos(chargesOutstanding(overdue))}</dd>
          </div>
          <div>
            <dt className="text-muted">Not yet due</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatPesos(chargesOutstanding(upcoming))}</dd>
          </div>
          <div>
            <dt className="text-muted">Open charges</dt>
            <dd className="text-lg font-semibold tabular-nums">{charges.length}</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-muted">To record a payment, open the tenant&apos;s lease. Late fees and reminders are added by the daily scheduled run, from Settings.</p>
      </Card>

      {unapplied.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-medium">Payments with money not yet applied</h2>
          <p className="text-sm text-muted">This happens when a paid charge is voided. Open the payment to apply the money to another charge.</p>
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {unapplied.map((payment) => (
              <li key={payment.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <Link href={`/admin/finance/payments/${payment.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                  {label(payment.lease_id).tenant}
                </Link>
                <p className="font-medium tabular-nums">{formatPesos(paymentUnapplied(payment))}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Overdue</h2>
        {overdue.length === 0 ? <EmptyState title="Nothing is overdue" /> : list(overdue)}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Due next</h2>
        {soon.length === 0 ? <EmptyState title="Nothing else is owed">Charges appear here when a lease is activated.</EmptyState> : list(soon)}
        {upcoming.length > soon.length ? <p className="text-xs text-muted">Showing the next {soon.length} of {upcoming.length}. Open a lease to see all of its charges.</p> : null}
      </section>
    </div>
  );
}

export default function FinancePage() {
  return (
    <>
      <PageHeading title="Finance" lead="What tenants owe, the payments received, receipts and the ledger." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading what is owed…" />}>
        <Owed />
      </Suspense>
    </>
  );
}
