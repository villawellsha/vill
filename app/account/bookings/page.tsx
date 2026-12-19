import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { Facts } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { cancelMyReservationAction } from "@/lib/bookings/actions";
import { RESERVATION_STATUS_LABELS, isLiveReservation } from "@/lib/bookings/constants";
import { placeTitles } from "@/lib/bookings/queries";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "My bookings" };

async function Bookings() {
  const viewer = await requireAccess("/account/bookings");
  const supabase = await createClient();
  const { data: reservations, error } = await supabase
    .from("reservations")
    .select("id, unit_id, bed_id, status, hold_until, fee_centavos, closed_reason, created_at")
    .eq("applicant_id", viewer.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error || !reservations) return <Notice tone="error">Your bookings could not be loaded. Reload the page to try again.</Notice>;
  if (reservations.length === 0) {
    return <EmptyState title="No bookings yet">When our staff hold a place for you, it appears here with the date the hold ends.</EmptyState>;
  }
  const title = await placeTitles(supabase, reservations);
  return (
    <ul className="space-y-4">
      {reservations.map((reservation) => (
        <li key={reservation.id}>
          <Card className="space-y-3">
            <h2 className="text-lg font-medium">{title(reservation)}</h2>
            <Facts
              rows={[
                ["Status", RESERVATION_STATUS_LABELS[reservation.status]],
                ["Made", formatManilaDateTime(reservation.created_at)],
                ...(reservation.hold_until ? ([["Held until", `${formatManilaDateTime(reservation.hold_until)} (Manila time)`]] as [string, string][]) : []),
                ["Holding fee", reservation.fee_centavos === 0 ? "None" : formatPesos(reservation.fee_centavos)],
                ...(reservation.closed_reason !== "" ? ([["Reason", reservation.closed_reason]] as [string, string][]) : []),
              ]}
            />
            {isLiveReservation(reservation.status) ? (
              <ActionButton action={cancelMyReservationAction} hidden={{ id: reservation.id }} confirm="Cancel this booking? The place will no longer be held for you.">
                Cancel booking
              </ActionButton>
            ) : null}
          </Card>
        </li>
      ))}
    </ul>
  );
}

export default function MyBookingsPage() {
  return (
    <>
      <PageHeading title="My bookings" lead="Places held for you. A hold ends by itself at the time shown unless it becomes a lease." />
      <Suspense fallback={<Loading />}>
        <Bookings />
      </Suspense>
    </>
  );
}
