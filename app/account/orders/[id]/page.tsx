import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { Crumbs } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading, buttonClass } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatReceiptNumber } from "@/lib/billing/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { formatPesos } from "@/lib/money";
import { cancelOrderAction } from "@/lib/payments/actions";
import { ORDER_STATUS_LABELS, REFUND_STATUS_LABELS } from "@/lib/payments/constants";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Online payment" };

/**
 * Where the payer lands after the gateway's page. Rule 32: this page never
 * marks anything paid. It only shows what the database says, which changes
 * when the gateway's signed message arrives.
 */
async function Order({ params }: Pick<PageProps<"/account/orders/[id]">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/account/orders");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  await supabase.rpc("expire_stale");
  const { data: order } = await supabase.from("orders").select("*").eq("id", id).eq("payer_id", viewer.id).maybeSingle();
  if (!order) notFound();
  const [{ data: items }, { data: payments }] = await Promise.all([
    supabase.from("order_items").select("id, description, amount_centavos").eq("order_id", id).order("created_at"),
    supabase.from("payments").select("id, amount_centavos, refunded_centavos, status").eq("order_id", id).order("created_at"),
  ]);
  const paymentIds = (payments ?? []).map((payment) => payment.id);
  const [{ data: receipts }, { data: refunds }] = await Promise.all([
    paymentIds.length > 0 ? supabase.from("receipts").select("id, number, payment_id").in("payment_id", paymentIds) : Promise.resolve({ data: [] }),
    paymentIds.length > 0 ? supabase.from("refunds").select("id, amount_centavos, status").in("payment_id", paymentIds).order("created_at") : Promise.resolve({ data: [] }),
  ]);
  // Booking flow, last step (SPEC §6.1): the confirmation with the booking code, once the webhook has confirmed the fee.
  const { data: booking } = order.reservation_id
    ? await supabase.from("reservations").select("status, booking_code, hold_until").eq("id", order.reservation_id).maybeSingle()
    : { data: null };
  const back = order.purpose === "holding_fee" ? { href: "/account/bookings", label: "My bookings" } : { href: "/account/payments", label: "Charges and payments" };

  return (
    <div className="space-y-5">
      <Crumbs trail={[back]} />
      <PageHeading title={`Online payment of ${formatPesos(order.total_centavos)}`} lead={ORDER_STATUS_LABELS[order.status]} />

      {order.status === "pending" ? (
        <Notice>
          We have not received confirmation of this payment. If you have just paid, it usually arrives within a minute: reload this page. Nothing is marked as paid until our payment partner confirms it to us.
        </Notice>
      ) : null}
      {order.status === "paid" ? <Notice tone="ok">Your payment was received. Thank you.</Notice> : null}
      {order.status === "paid" && booking?.booking_code ? (
        <Card className="space-y-2">
          <h2 className="text-lg font-medium">Your booking is confirmed</h2>
          <p>
            <span className="text-sm text-muted">Booking code</span>
            <br />
            <span className="font-mono text-2xl font-semibold tracking-widest">{booking.booking_code}</span>
          </p>
          <p className="text-sm">
            {booking.status === "active" && booking.hold_until ? `The place is held for you until ${formatManilaDateTime(booking.hold_until)} (Manila time). ` : ""}
            Our staff will contact you about your lease. Keep the code: you give it when you check in. It is also under My bookings.
          </p>
        </Card>
      ) : null}
      {order.status === "expired" || order.status === "cancelled" ? (
        <Notice>This checkout is closed and was not paid. If you did pay on the payment page after it closed, that money is returned to you in full, automatically.</Notice>
      ) : null}
      {order.status === "refunded" ? <Notice>This payment was refunded in full.</Notice> : null}

      <Card className="space-y-3">
        <dl className="divide-y divide-line text-sm">
          {(items ?? []).map((item) => (
            <div key={item.id} className="flex items-baseline justify-between gap-4 py-2">
              <dt className="min-w-0">{item.description}</dt>
              <dd className="shrink-0 tabular-nums">{formatPesos(item.amount_centavos)}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 py-2 font-medium">
            <dt>Total</dt>
            <dd className="shrink-0 tabular-nums">{formatPesos(order.total_centavos)}</dd>
          </div>
        </dl>
        {order.status === "pending" ? (
          <div className="space-y-3">
            <p className="text-sm">This checkout stays open until {formatManilaDateTime(order.expires_at)} (Manila time).</p>
            {order.checkout_url ? (
              <a href={order.checkout_url} className={buttonClass("primary")}>
                Go to the payment page
              </a>
            ) : null}
            <ActionButton action={cancelOrderAction} hidden={{ order_id: order.id }} pendingLabel="Cancelling…" confirm="Cancel this checkout? Nothing is charged.">
              Cancel this checkout
            </ActionButton>
          </div>
        ) : null}
        {(receipts ?? []).map((receipt) => (
          <p key={receipt.id}>
            <Link href={`/account/receipts/${receipt.id}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
              Receipt {formatReceiptNumber(receipt.number)}
            </Link>
          </p>
        ))}
        {(refunds ?? []).map((refund) => (
          <p key={refund.id} className="text-sm">
            Refund of {formatPesos(refund.amount_centavos)}: {REFUND_STATUS_LABELS[refund.status]}
          </p>
        ))}
      </Card>
      <p className="text-sm">
        <Link href={back.href} className="text-brand underline underline-offset-2">
          Back to {back.label.toLowerCase()}
        </Link>
      </p>
    </div>
  );
}

export default function OrderPage({ params }: PageProps<"/account/orders/[id]">) {
  return (
    <Suspense fallback={<Loading label="Checking the payment…" />}>
      <Order params={params} />
    </Suspense>
  );
}
