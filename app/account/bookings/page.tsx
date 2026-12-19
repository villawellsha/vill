import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { Facts } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading, buttonClass } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { cancelMyReservationAction } from "@/lib/bookings/actions";
import { RESERVATION_STATUS_LABELS, isLiveReservation } from "@/lib/bookings/constants";
import { policyLines } from "@/lib/bookings/policy";
import { placeTitles } from "@/lib/bookings/queries";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { REFUND_STATUS_LABELS } from "@/lib/payments/constants";
import type { RefundPreview } from "@/lib/supabase/database.types";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My bookings" };

async function Bookings() {
  const viewer = await requireAccess("/account/bookings");
  const supabase = await createClient();
  // An unpaid checkout past its time is closed first, so this page never offers one that cannot be paid.
  await supabase.rpc("expire_stale");
  const { data: reservations, error } = await supabase
    .from("reservations")
    .select("id, unit_id, bed_id, status, source, hold_until, fee_centavos, closed_reason, created_at, booking_code, policy_snapshot, desired_move_in, checked_in_at")
    .eq("applicant_id", viewer.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error || !reservations) return <Notice tone="error">Your bookings could not be loaded. Reload the page to try again.</Notice>;
  if (reservations.length === 0) {
    return <EmptyState title="No bookings yet">A place you book online, or one our staff hold for you, appears here with its booking code and the date the hold ends.</EmptyState>;
  }
  const ids = reservations.map((reservation) => reservation.id);
  const [title, { data: orders }, { data: payments }] = await Promise.all([
    placeTitles(supabase, reservations),
    supabase.from("orders").select("id, reservation_id, status, expires_at").in("reservation_id", ids).eq("status", "pending"),
    supabase.from("payments").select("id, reservation_id").in("reservation_id", ids),
  ]);
  const paymentIds = (payments ?? []).map((payment) => payment.id);
  const { data: refunds } = paymentIds.length > 0 ? await supabase.from("refunds").select("id, payment_id, amount_centavos, status").in("payment_id", paymentIds).order("created_at") : { data: [] };
  const previews = new Map<string, RefundPreview>();
  await Promise.all(
    reservations
      .filter((reservation) => reservation.status === "active" && reservation.fee_centavos > 0)
      .map(async (reservation) => {
        const { data } = await supabase.rpc("reservation_refund_preview", { p_reservation_id: reservation.id });
        if (data) previews.set(reservation.id, data);
      }),
  );

  return (
    <ul className="space-y-4">
      {reservations.map((reservation) => {
        const order = (orders ?? []).find((row) => row.reservation_id === reservation.id);
        const preview = previews.get(reservation.id);
        const paid = (payments ?? []).filter((payment) => payment.reservation_id === reservation.id).map((payment) => payment.id);
        const returned = (refunds ?? []).filter((refund) => paid.includes(refund.payment_id));
        const live = isLiveReservation(reservation.status);
        const cancelText = preview
          ? preview.refund_centavos > 0
            ? `Cancel this booking? ${formatPesos(preview.refund_centavos)} of your holding fee (${preview.refund_percent}%) is returned under the cancellation policy. The place will no longer be held for you.`
            : "Cancel this booking? Under the cancellation policy, none of your holding fee is returned. The place will no longer be held for you."
          : "Cancel this booking? The place will no longer be held for you.";
        return (
          <li key={reservation.id}>
            <Card className="space-y-3">
              <h2 className="text-lg font-medium">{title(reservation)}</h2>
              {reservation.booking_code ? (
                <p>
                  <span className="text-sm text-muted">Booking code</span>
                  <br />
                  <span className="font-mono text-2xl font-semibold tracking-widest">{reservation.booking_code}</span>
                </p>
              ) : null}
              <Facts
                rows={[
                  ["Status", reservation.checked_in_at ? "Checked in" : RESERVATION_STATUS_LABELS[reservation.status]],
                  ["Made", formatManilaDateTime(reservation.created_at)],
                  ...(reservation.desired_move_in ? ([["Move-in date", formatManilaDay(reservation.desired_move_in)]] as [string, string][]) : []),
                  ...(live && reservation.hold_until ? ([["Held until", `${formatManilaDateTime(reservation.hold_until)} (Manila time)`]] as [string, string][]) : []),
                  ["Holding fee", reservation.fee_centavos === 0 ? "None" : `${formatPesos(reservation.fee_centavos)}${reservation.status === "pending_payment" ? " (not paid yet)" : ""}`],
                  ...(reservation.checked_in_at ? ([["Checked in", formatManilaDateTime(reservation.checked_in_at)]] as [string, string][]) : []),
                  ...(reservation.closed_reason !== "" ? ([["Reason", reservation.closed_reason]] as [string, string][]) : []),
                ]}
              />
              {returned.map((refund) => (
                <p key={refund.id} className="text-sm">
                  Refund of {formatPesos(refund.amount_centavos)}: {REFUND_STATUS_LABELS[refund.status]}
                </p>
              ))}
              {reservation.status === "pending_payment" && order ? (
                <div className="space-y-2">
                  <Notice>The place is kept for you until {formatManilaDateTime(order.expires_at)} (Manila time). It is reserved once the holding fee is paid.</Notice>
                  <Link href={`/account/orders/${order.id}`} className={buttonClass("primary")}>
                    Continue to payment
                  </Link>
                </div>
              ) : null}
              {reservation.status === "active" && reservation.booking_code ? (
                <p className="text-sm">Give this code when you check in. Check-in opens once your lease is active and the charges due at move-in are paid.</p>
              ) : null}
              {reservation.status === "active" && reservation.policy_snapshot ? (
                <details className="text-sm">
                  <summary className="flex min-h-11 cursor-pointer items-center text-brand underline underline-offset-2">Cancellation policy for this booking</summary>
                  <p className="font-medium">{reservation.policy_snapshot.name}</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {policyLines(reservation.policy_snapshot.tiers).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  {preview ? (
                    <p className="mt-2">
                      If you cancel today: {preview.refund_centavos > 0 ? `${formatPesos(preview.refund_centavos)} is returned (${preview.refund_percent}%).` : "nothing is returned."}
                    </p>
                  ) : null}
                </details>
              ) : null}
              {live ? (
                <ActionButton action={cancelMyReservationAction} hidden={{ id: reservation.id }} confirm={cancelText} pendingLabel="Cancelling…">
                  Cancel booking
                </ActionButton>
              ) : null}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

export default function MyBookingsPage() {
  return (
    <>
      <PageHeading title="My bookings" lead="Places reserved for you, with their booking codes. A hold ends by itself at the time shown unless it becomes a lease." />
      <Suspense fallback={<Loading />}>
        <Bookings />
      </Suspense>
    </>
  );
}
