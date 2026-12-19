import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, formatReceiptNumber } from "@/lib/billing/constants";
import { leaseLabels } from "@/lib/billing/queries";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Payments and receipts" };

async function Payments() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const { data: payments, error } = await supabase
    .from("payments")
    .select("id, lease_id, reservation_id, method, amount_centavos, status, created_at")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error || !payments) return <Notice tone="error">The payments could not be loaded. Reload the page to try again.</Notice>;
  if (payments.length === 0) return <EmptyState title="No payments yet">A payment appears here when staff record one on a lease.</EmptyState>;
  const [label, { data: receipts }] = await Promise.all([
    leaseLabels(supabase, payments.map((payment) => payment.lease_id)),
    supabase.from("receipts").select("payment_id, number").in("payment_id", payments.map((payment) => payment.id)),
  ]);
  const receiptOf = new Map((receipts ?? []).map((receipt) => [receipt.payment_id, receipt.number]));
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {payments.map((payment) => {
        const number = receiptOf.get(payment.id);
        return (
          <li key={payment.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <div className="min-w-0">
              <Link href={`/admin/finance/payments/${payment.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                {payment.lease_id ? label(payment.lease_id).tenant : "Holding fee"}
              </Link>
              <p className="text-xs text-muted">
                {formatManilaDateTime(payment.created_at)} · {PAYMENT_METHOD_LABELS[payment.method]} · {PAYMENT_STATUS_LABELS[payment.status]}
                {number !== undefined ? ` · receipt ${formatReceiptNumber(number)}` : ""}
              </p>
            </div>
            <p className="font-medium tabular-nums">{formatPesos(payment.amount_centavos)}</p>
          </li>
        );
      })}
    </ul>
  );
}

export default function PaymentsPage() {
  return (
    <>
      <PageHeading title="Payments and receipts" lead="Every payment, newest first. Open one for its receipt and what it paid for." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading payments…" />}>
        <Payments />
      </Suspense>
    </>
  );
}
