import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { FieldsForm } from "@/components/forms/fields-form";
import { Fold } from "@/components/inventory/crumbs";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { resolveRefundAction } from "@/lib/payments/actions";
import { REFUND_CHANNEL_LABELS, REFUND_STATUS_LABELS, refundNeedsChecking } from "@/lib/payments/constants";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Refunds" };

async function Refunds() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const { data: refunds, error } = await supabase.from("refunds").select("*").order("created_at", { ascending: false }).limit(300);
  if (error || !refunds) return <Notice tone="error">The refunds could not be loaded. Reload the page to try again.</Notice>;
  if (refunds.length === 0) return <EmptyState title="No refund yet">To refund a payment, open it under Payments and receipts.</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {refunds.map((refund) => (
        <li key={refund.id} className="space-y-2 px-4 py-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="font-medium">
              {REFUND_STATUS_LABELS[refund.status]} · {REFUND_CHANNEL_LABELS[refund.channel]}
            </p>
            <p className="font-medium tabular-nums">{formatPesos(refund.amount_centavos)}</p>
          </div>
          <p className="break-words">{refund.reason}</p>
          <p className="text-xs text-muted">
            {formatManilaDateTime(refund.created_at)}
            {refund.automatic ? " · made by a rule" : " · asked for by staff"}
            {refund.reference !== "" ? ` · ref ${refund.reference}` : ""}
            {refund.failed_reason !== "" ? ` · ${refund.failed_reason}` : ""}
          </p>
          <Link href={`/admin/finance/payments/${refund.payment_id}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
            Open the payment
          </Link>
          {refund.status === "pending" && refund.channel === "gateway" ? (
            <div className="space-y-2">
              {refundNeedsChecking(refund) ? (
                <Notice>
                  This refund was sent to the payment gateway, which gave no clear answer. Look it up in the gateway&apos;s dashboard before settling it. It is not sent again by itself.
                </Notice>
              ) : null}
              <Fold title="Settle this refund by hand">
                <FieldsForm
                  action={resolveRefundAction}
                  fields={[
                    {
                      name: "result",
                      label: "What the gateway's records show",
                      kind: "select",
                      options: [
                        { value: "failed", label: "It did not go through (nothing was sent back)" },
                        { value: "succeeded", label: "It went through (the money was sent back)" },
                      ],
                    },
                    { name: "note", label: "What you found", kind: "text", maxLength: 300, wide: true },
                  ]}
                  values={{ result: "failed" }}
                  hidden={{ refund_id: refund.id }}
                  submitLabel="Settle"
                  idPrefix={`settle-${refund.id}`}
                  kind="secondary"
                />
                <p className="mt-2 text-xs text-muted">Staff can cancel a refund that was never sent. Anything that was sent is settled by an admin.</p>
              </Fold>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default function RefundsPage() {
  return (
    <>
      <PageHeading title="Refunds" lead="Every refund, newest first. A refund is counted when it has succeeded." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading refunds…" />}>
        <Refunds />
      </Suspense>
    </>
  );
}
