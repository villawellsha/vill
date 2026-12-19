import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReceiptView } from "@/components/billing/receipt-view";
import { chargeLabel } from "@/components/charges-list";
import { FieldsForm } from "@/components/forms/fields-form";
import { Crumbs, Facts } from "@/components/inventory/crumbs";
import { Card, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { applyCreditAction } from "@/lib/billing/actions";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, chargeBalance, paymentUnapplied } from "@/lib/billing/constants";
import { leaseLabels } from "@/lib/billing/queries";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Payment" };

async function Payment({ params }: Pick<PageProps<"/admin/finance/payments/[id]">, "params">) {
  const { id } = await params;
  await requireAccess("/admin/finance");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: payment } = await supabase.from("payments").select("*").eq("id", id).maybeSingle();
  if (!payment) notFound();
  const [{ data: receipt }, { data: allocations }, label, { data: open }] = await Promise.all([
    supabase.from("receipts").select("*").eq("payment_id", id).maybeSingle(),
    supabase.from("payment_allocations").select("id, charge_id, amount_centavos, reason, created_at").eq("payment_id", id).order("created_at"),
    leaseLabels(supabase, [payment.lease_id]),
    payment.lease_id
      ? supabase.from("charges").select("id, type, description, period_start, period_end, amount_centavos, paid_centavos, due_date, status").eq("lease_id", payment.lease_id).in("status", ["unpaid", "partial"]).order("due_date")
      : Promise.resolve({ data: [] }),
  ]);
  const chargeIds = [...new Set((allocations ?? []).map((row) => row.charge_id))];
  const { data: charges } = chargeIds.length > 0 ? await supabase.from("charges").select("id, type, description, period_start, period_end").in("id", chargeIds) : { data: [] };
  const chargeOf = new Map((charges ?? []).map((charge) => [charge.id, charge]));
  const left = paymentUnapplied(payment);
  const who = label(payment.lease_id);

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/finance", label: "Finance" }, { href: "/admin/finance/payments", label: "Payments" }]} />
      <PageHeading title={`Payment of ${formatPesos(payment.amount_centavos)}`} lead={`${PAYMENT_STATUS_LABELS[payment.status]} · ${PAYMENT_METHOD_LABELS[payment.method]}`} />

      <Card className="space-y-3">
        <Facts
          rows={[
            ["From", payment.lease_id ? who.tenant : "A person booking a place"],
            ...(payment.lease_id ? ([["Place", who.place]] as [string, string][]) : []),
            ["Entered", formatManilaDateTime(payment.created_at)],
            ...(payment.paid_on ? ([["Date received", formatManilaDay(payment.paid_on)]] as [string, string][]) : []),
            ...(payment.reference !== "" ? ([["Reference", payment.reference]] as [string, string][]) : []),
            ...(payment.note !== "" ? ([["Note", payment.note]] as [string, string][]) : []),
            ["Applied to charges", formatPesos(payment.applied_centavos)],
            ...(payment.refunded_centavos > 0 ? ([["Refunded", formatPesos(payment.refunded_centavos)]] as [string, string][]) : []),
            ...(payment.status === "confirmed" ? ([["Not yet applied", formatPesos(left)]] as [string, string][]) : []),
            ...(payment.status === "rejected" ? ([["Reason for rejecting", payment.rejected_reason]] as [string, string][]) : []),
          ]}
        />
        {payment.lease_id ? (
          <p className="text-sm">
            <Link href={`/admin/leases/${payment.lease_id}`} className="text-brand underline underline-offset-2">
              Open the lease
            </Link>
          </p>
        ) : null}
      </Card>

      {left > 0 && payment.lease_id ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Apply the money not yet applied</h2>
          {(open ?? []).length === 0 ? (
            <p className="text-sm">No charge on this lease is open, so there is nothing to apply {formatPesos(left)} to.</p>
          ) : (
            <FieldsForm
              action={applyCreditAction}
              fields={[
                {
                  name: "charge_id",
                  label: "Apply to",
                  kind: "select",
                  wide: true,
                  emptyLabel: "The oldest charges first",
                  options: (open ?? []).map((charge) => ({ value: charge.id, label: `${chargeLabel(charge)} · ${formatPesos(chargeBalance(charge))} left` })),
                },
              ]}
              hidden={{ payment_id: payment.id }}
              submitLabel={`Apply ${formatPesos(left)}`}
              idPrefix="apply"
              kind="secondary"
            />
          )}
        </Card>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">What it paid for</h2>
        {(allocations ?? []).length === 0 ? (
          <p className="text-sm text-muted">Nothing has been applied to a charge.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {(allocations ?? []).map((row) => {
              const charge = chargeOf.get(row.charge_id);
              return (
                <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p>{charge ? chargeLabel(charge) : "A charge"}</p>
                    <p className="text-xs text-muted">
                      {formatManilaDateTime(row.created_at)}
                      {row.reason !== "" ? ` · ${row.reason}` : ""}
                    </p>
                  </div>
                  <p className="font-medium tabular-nums">{formatPesos(row.amount_centavos)}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Receipt</h2>
        {receipt ? <ReceiptView receipt={receipt} /> : <p className="text-sm text-muted">A receipt is issued when a payment is confirmed.</p>}
      </section>
    </div>
  );
}

export default function PaymentPage({ params }: PageProps<"/admin/finance/payments/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the payment…" />}>
      <Payment params={params} />
    </Suspense>
  );
}
