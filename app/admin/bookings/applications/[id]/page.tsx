import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { Crumbs, Facts } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { approveApplicationAction, declineApplicationAction, endReservationAction, placeHoldAction, startReviewAction } from "@/lib/bookings/actions";
import { APPLICATION_STATUS_LABELS, BOOKING_EVENT_LABELS, RESERVATION_STATUS_LABELS, isLiveReservation, isOpenApplication } from "@/lib/bookings/constants";
import { profileNames } from "@/lib/bookings/queries";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { listPlaces, placeLabel } from "@/lib/leads/queries";
import { LEASE_STATUS_LABELS } from "@/lib/leases/constants";
import { signedUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Application" };

async function Application({ params }: Pick<PageProps<"/admin/bookings/applications/[id]">, "params">) {
  const { id } = await params;
  await requireAccess("/admin/bookings");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: application } = await supabase.from("applications").select("*").eq("id", id).maybeSingle();
  if (!application) notFound();

  const [places, { data: reservations }, { data: holdDays }, { data: leases }] = await Promise.all([
    listPlaces(supabase),
    supabase.from("reservations").select("id, status, hold_until, note, closed_reason, created_at").eq("application_id", id).order("created_at", { ascending: false }),
    supabase.from("settings").select("value").eq("key", "hold_days").maybeSingle(),
    supabase.from("leases").select("id, status").eq("application_id", id).order("created_at", { ascending: false }).limit(1),
  ]);
  const lease = leases?.[0];
  const reservationIds = (reservations ?? []).map((reservation) => reservation.id);
  const [{ data: events }, idLink] = await Promise.all([
    reservationIds.length > 0
      ? supabase.from("booking_events").select("id, reservation_id, event, actor_id, note, created_at").in("reservation_id", reservationIds).order("created_at")
      : Promise.resolve({ data: [] as { id: string; reservation_id: string; event: keyof typeof BOOKING_EVENT_LABELS; actor_id: string | null; note: string; created_at: string }[] }),
    application.id_file_path ? signedUrl(supabase, application.id_file_path) : Promise.resolve(null),
  ]);
  const people = await profileNames(supabase, [application.applicant_id, application.decided_by, ...(events ?? []).map((event) => event.actor_id)]);
  const applicant = people.get(application.applicant_id);
  const open = isOpenApplication(application.status);
  const live = (reservations ?? []).find((reservation) => isLiveReservation(reservation.status));
  const canHold = (open || application.status === "approved") && !live;
  const defaultDays = typeof holdDays?.value === "number" ? String(holdDays.value) : "";

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/bookings", label: "Applications and holds" }]} />
      <PageHeading title={applicant?.name ?? "Application"} lead={`${APPLICATION_STATUS_LABELS[application.status]} · sent ${formatManilaDateTime(application.created_at)}`} />

      <Card>
        <Facts
          rows={[
            ["Place", placeLabel(places, application)],
            ["Mobile", applicant?.mobile ?? ""],
            ["Email", applicant?.email ?? ""],
            ["Move-in date", formatManilaDay(application.desired_move_in)],
            ["Months", application.stay_months === null ? "Not given" : String(application.stay_months)],
            ["People", String(application.occupants)],
            ["Employer, business or school", application.employer_or_business],
            [
              "ID",
              application.id_file_path === null ? (
                "Not attached"
              ) : idLink ? (
                <a href={idLink} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">
                  Open the ID (the link works for 10 minutes)
                </a>
              ) : (
                "Attached, but it could not be opened just now. Reload the page."
              ),
            ],
            ...(application.decision_note !== "" ? ([[application.status === "declined" ? "Reason given" : "Note", application.decision_note]] as [string, string][]) : []),
            ...(application.decided_at && application.decided_by
              ? ([["Decided", `${formatManilaDateTime(application.decided_at)} by ${people.get(application.decided_by)?.name ?? "a staff member"}`]] as [string, string][])
              : []),
          ]}
        />
        {application.inquiry_id ? (
          <p className="mt-3 text-sm">
            <Link href={`/admin/leads/${application.inquiry_id}`} className="text-brand underline underline-offset-2">
              Open the inquiry this came from
            </Link>
          </p>
        ) : null}
      </Card>

      {open ? (
        <Card className="space-y-4">
          <h2 className="text-lg font-medium">Decide</h2>
          {application.status === "submitted" ? (
            <ActionButton action={startReviewAction} hidden={{ id: application.id }}>
              Mark as under review
            </ActionButton>
          ) : null}
          <FieldsForm
            action={approveApplicationAction}
            fields={[{ name: "note", label: "Note for the applicant", kind: "textarea", maxLength: 1000, wide: true, optional: true }]}
            hidden={{ id: application.id }}
            submitLabel="Approve"
            idPrefix="approve"
          />
          <FieldsForm
            action={declineApplicationAction}
            fields={[{ name: "reason", label: "Reason for declining (the applicant is told)", kind: "textarea", maxLength: 1000, wide: true }]}
            hidden={{ id: application.id }}
            submitLabel="Decline"
            idPrefix="decline"
            kind="secondary"
          />
          <p className="text-xs text-muted">Declining releases any hold made for this application.</p>
        </Card>
      ) : (
        <Notice>
          This application is {APPLICATION_STATUS_LABELS[application.status].toLowerCase()}. It is no longer decided here.
          {lease ? (
            <>
              {" "}
              <Link href={`/admin/leases/${lease.id}`} className="text-brand underline underline-offset-2">
                Open its lease ({LEASE_STATUS_LABELS[lease.status].toLowerCase()})
              </Link>
            </>
          ) : null}
        </Notice>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Hold on the place</h2>
        {(reservations ?? []).length === 0 ? <p className="text-sm text-muted">No hold has been made for this application.</p> : null}
        {(reservations ?? []).map((reservation) => (
          <Card key={reservation.id} className="space-y-3">
            <p className="font-medium">
              {RESERVATION_STATUS_LABELS[reservation.status]}
              {isLiveReservation(reservation.status) && reservation.hold_until ? ` until ${formatManilaDateTime(reservation.hold_until)}` : ""}
            </p>
            {reservation.note !== "" ? <p className="text-sm">{reservation.note}</p> : null}
            <ul className="space-y-1 text-sm">
              {(events ?? [])
                .filter((event) => event.reservation_id === reservation.id)
                .map((event) => (
                  <li key={event.id}>
                    {formatManilaDateTime(event.created_at)} · {BOOKING_EVENT_LABELS[event.event]}
                    {event.note !== "" ? ` · ${event.note}` : ""} · {event.actor_id ? (people.get(event.actor_id)?.name ?? "a person") : "the system"}
                  </li>
                ))}
            </ul>
            {isLiveReservation(reservation.status) ? (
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
            ) : null}
          </Card>
        ))}
        {canHold ? (
          <Card>
            <FieldsForm
              action={placeHoldAction}
              fields={[
                { name: "days", label: "Days to hold", kind: "number", hint: defaultDays ? `Leave as is for the usual ${defaultDays} days. 1 to 90.` : "1 to 90.", optional: true },
                { name: "note", label: "Note", kind: "text", maxLength: 1000, optional: true },
              ]}
              values={{ days: defaultDays }}
              hidden={{ id: application.id }}
              submitLabel="Hold the place for this applicant"
              pendingLabel="Holding…"
              idPrefix="hold"
              kind="secondary"
            />
            <p className="mt-2 text-xs text-muted">No payment is taken. The place shows as Reserved and leaves the public site until the hold ends.</p>
          </Card>
        ) : null}
      </section>
    </div>
  );
}

export default function ApplicationPage({ params }: PageProps<"/admin/bookings/applications/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the application…" />}>
      <Application params={params} />
    </Suspense>
  );
}
