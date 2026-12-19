import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { LEDGER_DIRECTION_LABELS, LEDGER_TYPE_LABELS } from "@/lib/billing/constants";
import { leaseLabels } from "@/lib/billing/queries";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Ledger" };

async function Ledger() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const { data: entries, error } = await supabase
    .from("ledger_entries")
    .select("id, occurred_at, type, amount_centavos, direction, lease_id, payment_id, note")
    .order("occurred_at", { ascending: false })
    .limit(500);
  if (error || !entries) return <Notice tone="error">The ledger could not be loaded. Reload the page to try again.</Notice>;
  if (entries.length === 0) return <EmptyState title="The ledger is empty">Every payment, refund and void writes one line here.</EmptyState>;
  const label = await leaseLabels(supabase, entries.map((entry) => entry.lease_id));
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
          <div className="min-w-0">
            <p className="font-medium">
              {LEDGER_TYPE_LABELS[entry.type]} · {entry.lease_id ? label(entry.lease_id).tenant : "No lease"}
            </p>
            <p className="text-xs text-muted">
              {formatManilaDateTime(entry.occurred_at)} · {LEDGER_DIRECTION_LABELS[entry.direction]}
              {entry.note !== "" ? ` · ${entry.note}` : ""}
            </p>
            {entry.payment_id ? (
              <Link href={`/admin/finance/payments/${entry.payment_id}`} className="text-xs text-brand underline underline-offset-2">
                Open the payment
              </Link>
            ) : null}
          </div>
          <p className="font-medium tabular-nums">
            {entry.direction === "out" ? "-" : ""}
            {formatPesos(entry.amount_centavos)}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function LedgerPage() {
  return (
    <>
      <PageHeading title="Ledger" lead="One line for every movement of money, newest first. Lines are never changed or removed." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading the ledger…" />}>
        <Ledger />
      </Suspense>
    </>
  );
}
