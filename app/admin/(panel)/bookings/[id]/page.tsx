import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, FormMessage, SelectField, SubmitButton, TextField } from "@/components/admin/form";
import { EmptyState, Notice, PageHeader, Row, SOURCE_LABELS, StatusBadge, TextLink } from "@/components/admin/ui";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { findHolder } from "@/lib/availability";
import { peso } from "@/lib/pricing";
import { getBooking, listPendingTouching } from "@/lib/repo/bookings";
import { listPayments } from "@/lib/repo/payments";
import { ALLOWED_TRANSITIONS, balanceOf, describeHolder, isExpiring, venueContext } from "@/lib/services/bookings";
import { fmtDateTime, fmtWindow, nowManila } from "@/lib/time";
import { occasionLabel } from "@/lib/types";
import {
  cancelBookingAction,
  confirmBookingAction,
  declineBookingAction,
  moveBookingAction,
  recordPaymentAction,
} from "../../actions";

export const metadata: Metadata = { title: "Booking" };

export default async function BookingDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id: rawId } = await params;
  const sp = await searchParams;
  const id = Number(rawId);
  const booking = Number.isInteger(id) ? await getBooking(id) : null;
  if (!booking) notFound();

  const now = nowManila();
  const payments = await listPayments(booking.id);
  const balance = balanceOf(booking);
  const next = ALLOWED_TRANSITIONS[booking.status];
  const isPending = booking.status === "pending";
  const holder = isPending ? findHolder(booking, await venueContext(), booking.id) : null;
  const rivals = booking.status === "pending" || booking.status === "confirmed" ? await listPendingTouching(booking.start_at, booking.end_at, booking.id) : [];
  const canPay = booking.status !== "declined" && booking.status !== "cancelled";
  const depositLeft = Math.max(0, booking.deposit_due - booking.paid);

  return (
    <>
      <p className="mb-3 text-sm">
        <TextLink href="/admin/bookings">← All bookings</TextLink>
      </p>
      <PageHeader title={`${booking.guest_name}`} description={`${booking.code} · ${booking.package_name}`}>
        <StatusBadge status={booking.status} />
        {isExpiring(booking, now) ? <Badge variant="warning">Expiring: waiting over 48 hours</Badge> : null}
      </PageHeader>

      {sp.created ? <Notice tone="info" className="mb-4">Booking saved.</Notice> : null}

      {holder ? (
        <Notice className="mb-4">
          <strong>This request cannot be confirmed as it stands.</strong> The venue is already held by {describeHolder(holder)}
          {holder.type === "booking" ? (
            <>
              {" "}
              (<TextLink href={`/admin/bookings/${holder.booking.id}`}>open {holder.booking.code}</TextLink>)
            </>
          ) : null}
          . Decline it, or offer the guest another date.
        </Notice>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Booking</CardTitle>
            </CardHeader>
            <CardContent>
              <dl>
                <Row label="When">{fmtWindow(booking.start_at, booking.end_at)}</Row>
                <Row label="Package">
                  <TextLink href={`/admin/packages/${booking.package_id}`}>{booking.package_name || "Deleted package"}</TextLink> ({booking.kind})
                </Row>
                {booking.kind === "stay" ? <Row label="Nights">{booking.units}</Row> : null}
                <Row label="Guests">{booking.pax}</Row>
                <Row label="Occasion">{occasionLabel(booking.occasion)}</Row>
                <Row label="Mobile">
                  <a href={`tel:${booking.mobile}`} className="text-accent underline underline-offset-4">
                    {booking.mobile}
                  </a>
                </Row>
                <Row label="Email">
                  {booking.email ? (
                    <a href={`mailto:${booking.email}`} className="text-accent underline underline-offset-4">
                      {booking.email}
                    </a>
                  ) : (
                    "—"
                  )}
                </Row>
                <Row label="Special requests">{booking.requests || "—"}</Row>
                <Row label="Source">{SOURCE_LABELS[booking.source] ?? booking.source}</Row>
                <Row label="Requested">{fmtDateTime(booking.created_at)}</Row>
                {booking.decided_at ? <Row label="Decided">{fmtDateTime(booking.decided_at)}</Row> : null}
                {booking.status_reason ? <Row label="Reason">{booking.status_reason}</Row> : null}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Price</CardTitle>
            </CardHeader>
            <CardContent>
              <dl>
                <Row label={booking.kind === "stay" ? `Rate, ${booking.units} ${booking.units === 1 ? "night" : "nights"}` : "Rate"}>{peso(booking.subtotal)}</Row>
                <Row label="Extra guests">{peso(booking.extra_pax_total)}</Row>
                {booking.price_override_note ? (
                  <Row label="Price override">
                    {peso(booking.total)} <span className="block text-sm text-muted-foreground">{booking.price_override_note}</span>
                  </Row>
                ) : null}
                <Row label="Total">
                  <strong>{peso(booking.total)}</strong>
                </Row>
                <Row label="Deposit due">{peso(booking.deposit_due)}</Row>
                <Row label="Paid">{peso(booking.paid)}</Row>
                <Row label="Balance">
                  <strong data-testid="balance">{peso(balance)}</strong>
                </Row>
              </dl>
              <p className="mt-3 text-sm text-muted-foreground">
                The price was fixed when the booking was made. Changing a package&apos;s rates later does not change it.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Actions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {next.length === 0 ? (
                <p className="text-muted-foreground">This booking is {booking.status}. No further status changes are possible.</p>
              ) : null}

              {next.includes("confirmed") ? (
                <ActionForm action={confirmBookingAction} hidden={{ id: booking.id }} className="space-y-2">
                  <SubmitButton variant="accent" pendingText="Checking the date…">
                    Confirm booking
                  </SubmitButton>
                  <p className="text-sm text-muted-foreground">
                    Confirm once the deposit ({peso(booking.deposit_due)}) is in. The date is re-checked at the moment you confirm.
                  </p>
                  <FormMessage />
                </ActionForm>
              ) : null}

              {next.includes("ongoing") ? (
                <ActionForm action={moveBookingAction} hidden={{ id: booking.id, to: "ongoing" }} className="space-y-2">
                  <SubmitButton variant="accent">{booking.kind === "stay" ? "Check in (start stay)" : "Start event"}</SubmitButton>
                  <FormMessage />
                </ActionForm>
              ) : null}

              {next.includes("completed") ? (
                <ActionForm action={moveBookingAction} hidden={{ id: booking.id, to: "completed" }} className="space-y-2">
                  <SubmitButton variant="accent">Mark as completed</SubmitButton>
                  <FormMessage />
                </ActionForm>
              ) : null}

              {next.includes("declined") ? (
                <ActionForm action={declineBookingAction} hidden={{ id: booking.id }} className="space-y-2 border-t pt-4">
                  <TextField id="decline-reason" name="reason" label="Reason for declining" hint="Kept on the booking for your records." />
                  <SubmitButton variant="outline">Decline request</SubmitButton>
                  <FormMessage />
                </ActionForm>
              ) : null}

              {next.includes("cancelled") ? (
                <ActionForm action={cancelBookingAction} hidden={{ id: booking.id }} className="space-y-2 border-t pt-4">
                  <TextField id="cancel-reason" name="reason" label="Reason for cancelling" />
                  <SubmitButton variant="destructive">Cancel booking</SubmitButton>
                  <FormMessage />
                </ActionForm>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Payments</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {payments.length ? (
                <ul className="divide-y rounded-md border">
                  {payments.map((p) => (
                    <li key={p.id} className="flex flex-wrap justify-between gap-x-4 px-3 py-2">
                      <span>
                        <strong>{peso(p.amount)}</strong> · {p.kind} · {p.method}
                        {p.ref ? <span className="text-muted-foreground"> · ref {p.ref}</span> : null}
                      </span>
                      <span className="text-sm text-muted-foreground">{fmtDateTime(p.received_at)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No payments recorded yet." />
              )}
              {canPay ? (
                <ActionForm action={recordPaymentAction} hidden={{ id: booking.id }} className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    name="amount"
                    label="Amount (₱)"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    defaultValue={depositLeft > 0 ? depositLeft : balance > 0 ? balance : ""}
                  />
                  <SelectField
                    name="kind"
                    label="For"
                    defaultValue={depositLeft > 0 ? "deposit" : "balance"}
                    options={[
                      { value: "deposit", label: "Deposit" },
                      { value: "balance", label: "Balance" },
                      { value: "other", label: "Other" },
                    ]}
                  />
                  <SelectField
                    name="method"
                    label="Paid by"
                    defaultValue="gcash"
                    options={[
                      { value: "gcash", label: "GCash" },
                      { value: "cash", label: "Cash" },
                      { value: "bank", label: "Bank transfer" },
                    ]}
                  />
                  <TextField name="ref" label="Reference no." optional />
                  <TextField name="received_at" label="Received" type="datetime-local" defaultValue={now} className="sm:col-span-2" />
                  <div className="space-y-2 sm:col-span-2">
                    <SubmitButton variant="outline">Record payment</SubmitButton>
                    <FormMessage />
                  </div>
                </ActionForm>
              ) : null}
            </CardContent>
          </Card>

          {rivals.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Other pending requests for this time</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Pending requests do not hold the date. Whichever is confirmed first gets it; the others must then be declined.
                </p>
                <ul className="divide-y rounded-md border">
                  {rivals.map((r) => (
                    <li key={r.id}>
                      <Link href={`/admin/bookings/${r.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 px-3 py-2 hover:bg-muted">
                        <span>
                          <span className="font-mono text-xs">{r.code}</span> · {r.guest_name} · {r.package_name}
                        </span>
                        <span className="text-sm text-muted-foreground">requested {fmtDateTime(r.created_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
