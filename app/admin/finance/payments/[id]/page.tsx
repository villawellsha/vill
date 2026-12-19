import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReceiptView } from "@/components/billing/receipt-view";
import { chargeLabel } from "@/components/charges-list";
import { FieldsForm } from "@/components/forms/fields-form";
import { Crumbs, Facts, Fold } from "@/components/inventory/crumbs";
import { Card, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { applyCreditAction } from "@/lib/billing/actions";
import { requestRefundAction } from "@/lib/payments/actions";
import { REFUND_CHANNEL_LABELS, REFUND_STATUS_LABELS } from "@/lib/payments/constants";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, chargeBalance, paymentUnapplied } from "@/lib/billing/constants";
import { leaseLabels } from "@/lib/billing/queries";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { centavosToInput, formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Payment" };

async function Payment({ params }: Pick<PageProps<"/admin/finance/payments/[id]">, "params">) {
  const { id } = await params;
  await requireAccess("/admin/finance");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: payment } = await supabase.from("payments").select("*").eq("id", id).maybeSingle();
  if (!payment) notFound();
  const [{ data: receipt }, { data: allocations }, label, { data: open }, { data: refunds }] = await Promise.all([
    supabase.from("receipts").select("*").eq("payment_id", id).maybeSingle(),
    supabase.from("payment_allocations").select("id, charge_id, amount_centavos, reason, created_at").eq("payment_id", id).order("created_at"),
    leaseLabels(supabase, [payment.lease_id]),
    payment.lease_id
      ? supabase.from("charges").select("id, type, description, period_start, period_end, amount_centavos, paid_centavos, due_date, status").eq("lease_id", payment.lease_id).in("status", ["unpaid", "partial"]).order("due_date")
      : Promise.resolve({ data: [] }),
    supabase.from("refunds").select("id, amount_centavos, reason, status, channel, automatic, created_at, failed_reason").eq("payment_id", id).order("created_at"),
  ]);
  const onItsWay = (refunds ?? []).filter((refund) => refund.status === "pending").reduce((sum, refund) => sum + refund.amount_centavos, 0);
  const refundable = payment.status === "confirmed" ? Math.max(0, payment.amount_centavos - payment.refunded_centavos - onItsWay) : 0;
  const viaGateway = payment.method === "gateway" && payment.gateway_payment_id !== null;
  const chargeIds = [...new Set((allocations ?? []).map((row) => row.charge_id))];
  const { data: charges } = chargeIds.length > 0 ? await supabase.from("charges").select("id, type, description, period_start, period_end").in("id", chargeIds) : { data: [] };
  const chargeOf = new Map((charges ?? []).map((charge) => [charge.id, charge]));
  const left = Math.max(0, paymentUnapplied(payment) - onItsWay);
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
            ...(onItsWay > 0 ? ([["Refund on its way", formatPesos(onItsWay)]] as [string, string][]) : []),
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
        <h2 className="text-lg font-medium">Refunds</h2>
        {(refunds ?? []).length === 0 ? (
          <p className="text-sm text-muted">Nothing has been refunded.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {(refunds ?? []).map((refund) => (
              <li key={refund.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p>
                    {REFUND_STATUS_LABELS[refund.status]} · {REFUND_CHANNEL_LABELS[refund.channel]}
                  </p>
                  <p className="break-words text-xs text-muted">
                    {formatManilaDateTime(refund.created_at)} · {refund.reason}
                    {refund.failed_reason !== "" ? ` · ${refund.failed_reason}` : ""}
                  </p>
                </div>
                <p className="font-medium tabular-nums">{formatPesos(refund.amount_centavos)}</p>
              </li>
            ))}
          </ul>
        )}
        {refundable > 0 ? (
          <Fold title={`Refund this payment (up to ${formatPesos(refundable)})`}>
            <FieldsForm
              action={requestRefundAction}
              fields={[
                { name: "amount", label: "Amount to refund (pesos)", kind: "money" },
                {
                  name: "channel",
                  label: "How the money goes back",
                  kind: "select",
                  options: [
                    ...(viaGateway ? [{ value: "gateway", label: "Through the payment gateway, to the card or wallet that paid" }] : []),
                    { value: "offline", label: "Handed back by our office (cash or transfer), already done" },
                  ],
                },
                { name: "reference", label: "Reference, for money handed back", kind: "text", optional: true, maxLength: 100 },
                { name: "reason", label: "Reason", kind: "textarea", maxLength: 500, wide: true },
              ]}
              values={{ amount: centavosToInput(refundable), channel: viaGateway ? "gateway" : "offline" }}
              hidden={{ payment_id: payment.id }}
              submitLabel="Refund"
              pendingLabel="Refunding…"
              idPrefix="refund"
              kind="secondary"
            />
            <p className="mt-2 text-xs text-muted">
              A refund first takes money the payment has not applied, then comes off its charges, the latest due first; those charges show as owed again. Staff may refund up to the limit in Settings on one payment; more needs an admin.
            </p>
          </Fold>
        ) : null}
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
