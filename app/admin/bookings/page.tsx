import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { endReservationAction } from "@/lib/bookings/actions";
import { APPLICATION_STATUSES, APPLICATION_STATUS_LABELS, RESERVATION_STATUS_LABELS, isLiveReservation, isOpenApplication } from "@/lib/bookings/constants";
import { profileNames } from "@/lib/bookings/queries";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { listPlaces, placeLabel } from "@/lib/leads/queries";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Applications and holds" };

async function Board() {
  await requireAccess("/admin/bookings");
  const supabase = await createClient();
  const [{ data: applications, error }, { data: reservations, error: holdsError }, places] = await Promise.all([
    supabase.from("applications").select("id, applicant_id, unit_id, bed_id, desired_move_in, status, created_at").order("created_at", { ascending: false }).limit(400),
    supabase
      .from("reservations")
      .select("id, applicant_id, application_id, unit_id, bed_id, status, source, fee_centavos, booking_code, checked_in_at, hold_until, closed_reason, created_at")
      .order("created_at", { ascending: false })
      .limit(200),
    listPlaces(supabase),
  ]);
  if (error || holdsError || !applications || !reservations) return <Notice tone="error">The applications could not be loaded. Reload the page to try again.</Notice>;
  const people = await profileNames(supabase, [...applications.map((row) => row.applicant_id), ...reservations.map((row) => row.applicant_id)]);
  const nameOf = (id: string | null) => (id ? (people.get(id)?.name ?? "Unnamed person") : "Nobody named");
  const live = reservations.filter((reservation) => isLiveReservation(reservation.status));
  const past = reservations.filter((reservation) => !isLiveReservation(reservation.status));

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h2 className="text-lg font-medium">Applications</h2>
        {applications.length === 0 ? (
          <EmptyState title="No applications yet">Applications sent from a listing page appear here.</EmptyState>
        ) : (
          APPLICATION_STATUSES.map((status) => {
            const rows = applications.filter((application) => application.status === status);
            return (
              <details key={status} open={isOpenApplication(status) && rows.length > 0} className="rounded-lg border border-line bg-paper">
                <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 font-medium">
                  <span>{APPLICATION_STATUS_LABELS[status]}</span>
                  <span className="rounded-full border border-line bg-wash px-2 py-0.5 text-xs text-muted">{rows.length}</span>
                </summary>
                {rows.length === 0 ? (
                  <p className="border-t border-line px-4 py-3 text-sm text-muted">None.</p>
                ) : (
                  <ul className="divide-y divide-line border-t border-line">
                    {rows.map((application) => (
                      <li key={application.id} className="px-4 py-3">
                        <Link href={`/admin/bookings/applications/${application.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                          {nameOf(application.applicant_id)}
                        </Link>
                        <p className="text-sm">{placeLabel(places, application)}</p>
                        <p className="text-xs text-muted">
                          Sent {formatManilaDateTime(application.created_at)} · wants to move in {formatManilaDay(application.desired_move_in)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            );
          })
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Places on hold now</h2>
        <p className="text-sm text-muted">
          To hold a place with no payment, open the person&apos;s application. A place booked online is held once its holding fee is paid. Every hold ends by itself at the time shown. Ending a booking with a paid fee
          returns the fee: all of it when you decline, the cancellation policy&apos;s share when you cancel.
        </p>
        {live.length === 0 ? (
          <EmptyState title="Nothing is on hold" />
        ) : (
          <ul className="space-y-3">
            {live.map((reservation) => (
              <li key={reservation.id}>
                <Card className="space-y-3">
                  <p className="font-medium">{placeLabel(places, reservation)}</p>
                  <p className="text-sm">
                    For {nameOf(reservation.applicant_id)} · {RESERVATION_STATUS_LABELS[reservation.status]}
                    {reservation.hold_until ? ` until ${formatManilaDateTime(reservation.hold_until)}` : ""}
                  </p>
                  <p className="text-sm">
                    {reservation.source === "online" ? "Booked online" : "Held by staff"}
                    {reservation.fee_centavos > 0 ? ` · holding fee ${formatPesos(reservation.fee_centavos)}${reservation.status === "active" ? " paid" : " not paid yet"}` : " · no fee"}
                    {reservation.booking_code ? (
                      <>
                        {" · code "}
                        <span className="font-mono font-medium">{reservation.booking_code}</span>
                      </>
                    ) : null}
                  </p>
                  {reservation.application_id ? (
                    <p>
                      <Link href={`/admin/bookings/applications/${reservation.application_id}`} className="text-sm text-brand underline underline-offset-2">
                        Open the application
                      </Link>
                    </p>
                  ) : null}
                  <FieldsForm
                    action={endReservationAction}
                    fields={[
                      { name: "status", label: "End this hold", kind: "select", options: [{ value: "cancelled", label: "Cancel it" }, { value: "declined", label: "Decline it" }] },
                      { name: "reason", label: "Reason (the person is told)", kind: "text", maxLength: 1000 },
                    ]}
                    values={{ status: "cancelled" }}
                    hidden={{ id: reservation.id }}
                    submitLabel="End hold"
                    idPrefix={`end-${reservation.id}`}
                    kind="secondary"
                  />
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 ? (
        <details className="rounded-lg border border-line bg-paper">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 font-medium">Holds that ended ({past.length})</summary>
          <ul className="divide-y divide-line border-t border-line">
            {past.map((reservation) => (
              <li key={reservation.id} className="px-4 py-3 text-sm">
                <p className="font-medium">{placeLabel(places, reservation)}</p>
                <p>
                  For {nameOf(reservation.applicant_id)} · {RESERVATION_STATUS_LABELS[reservation.status]}
                  {reservation.closed_reason !== "" ? ` · ${reservation.closed_reason}` : ""}
                  {reservation.booking_code ? ` · code ${reservation.booking_code}` : ""}
                  {reservation.checked_in_at ? ` · checked in ${formatManilaDateTime(reservation.checked_in_at)}` : ""}
                </p>
                <p className="text-xs text-muted">Made {formatManilaDateTime(reservation.created_at)}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

export default function BookingsPage() {
  return (
    <>
      <PageHeading title="Applications and holds" lead="Review applications, approve or decline them, hold a place for an applicant, and follow online bookings. To check a tenant in by booking code, open Check-in." />
      <Suspense fallback={<Loading label="Loading applications…" />}>
        <Board />
      </Suspense>
    </>
  );
}
