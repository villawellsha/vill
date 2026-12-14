import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { CopyLink } from "@/components/copy-link";
import { Pin } from "@/components/icons";
import { HouseRules } from "@/components/site/house-rules";
import { Badge, type Tone } from "@/components/ui/badge";
import { Input, Label } from "@/components/ui/input";
import { site } from "@/content/site";
import { findBookingByToken } from "@/lib/bookings";
import { formatDateTime, formatSpan, formatStamp } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { peso } from "@/lib/format";
import { bookingMoney, isOverdue, KIND_LABEL, loadPayments } from "@/lib/payments";
import { getSettings } from "@/lib/settings";
import type { BookingStatus, Payment } from "@/lib/types";
import { submitPayment } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false }, referrer: "no-referrer" };

const STATUS: Record<BookingStatus, { title: string; body: string; tone: Tone }> = {
  pending: { title: "We're checking your payment", body: "Your date is held for you. We will confirm your booking once our staff verify your GCash payment.", tone: "amber" },
  confirmed: { title: "Confirmed", body: "Your booking is confirmed. We look forward to welcoming you.", tone: "green" },
  completed: { title: "Completed", body: "Thank you for choosing Villa Wellsha.", tone: "grey" },
  cancelled: { title: "Cancelled", body: "This booking has been cancelled and the date is released.", tone: "red" },
};

const PAYMENT_WORDS: Record<Payment["status"], { label: string; tone: Tone }> = {
  submitted: { label: "Being checked", tone: "amber" },
  verified: { label: "Received", tone: "green" },
  rejected: { label: "Not accepted", tone: "red" },
};

export default async function GuestBookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await getDb();
  const booking = await findBookingByToken(db, token);
  if (!booking) notFound();
  const payments = await loadPayments(db, booking.id);
  const settings = await getSettings(db);
  const money = bookingMoney(booking, payments);
  const status = STATUS[booking.status];
  const active = booking.status === "pending" || booking.status === "confirmed";
  const overdue = isOverdue(booking, money);

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 md:px-6 md:py-14">
      <p className="eyebrow text-primary">Your booking</p>
      <h1 className="display mt-3 text-[2.25rem] md:text-[3rem]">{status.title}</h1>
      <p className="mt-3 text-muted-foreground md:text-lg">{status.body}</p>
      {booking.status === "cancelled" && booking.cancel_reason && <p className="mt-2 text-sm">Reason: {booking.cancel_reason}</p>}

      <div className="mt-6 rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Booking code <span className="tabular ml-1 text-base font-semibold text-foreground">{booking.code}</span></p>
          <Badge tone={status.tone}>{status.title}</Badge>
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Package</dt><dd className="font-semibold">{booking.package_snapshot}</dd></div>
          <div><dt className="text-muted-foreground">Guests</dt><dd className="font-semibold">{booking.guests}</dd></div>
          <div className="sm:col-span-2"><dt className="text-muted-foreground">Date and time</dt><dd className="font-semibold">{formatSpan(booking.start_at, booking.end_at)}</dd></div>
          <div><dt className="text-muted-foreground">Booked for</dt><dd className="font-semibold">{booking.customer_name}</dd></div>
          {booking.occasion && <div><dt className="text-muted-foreground">Occasion</dt><dd className="font-semibold">{booking.occasion}</dd></div>}
        </dl>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-input p-4 text-sm">
        <p className="min-w-0 flex-1 basis-56">Keep this page&apos;s link. It is the only way to open your booking: the booking code alone will not open it.</p>
        <CopyLink />
      </div>

      <h2 className="display mt-12 text-2xl md:text-3xl">Payments</h2>
      <dl className="mt-4 space-y-2.5 rounded-xl border border-border bg-card p-5 text-sm">
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Total</dt><dd className="tabular font-semibold">{peso(booking.price_total)}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Paid and verified</dt><dd className="tabular font-semibold">{peso(money.paid)}</dd></div>
        {money.awaitingPrice > 0 && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Being checked</dt><dd className="tabular font-semibold">{peso(money.awaitingPrice)}</dd></div>}
        <div className="flex justify-between gap-4 border-t border-border pt-2.5"><dt className="font-semibold">Balance</dt><dd className="tabular text-lg font-semibold">{peso(Math.max(0, money.balance))}</dd></div>
        <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Damage deposit, refundable {money.damageDue === 0 && booking.damage_deposit > 0 ? "(received)" : ""}</dt><dd className="tabular font-semibold">{peso(booking.damage_deposit)}</dd></div>
        {money.damageReturned > 0 && <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Damage deposit returned</dt><dd className="tabular font-semibold">{peso(money.damageReturned)}</dd></div>}
        {active && (money.balance > 0 || money.damageDue > 0) && (
          <p className={`pt-1 ${overdue ? "font-semibold text-bad" : "text-muted-foreground"}`}>
            {overdue ? "Overdue: the" : "The"} balance and the damage deposit {overdue ? "were" : "are"} due by <span className="font-semibold text-foreground">{formatDateTime(money.dueAt)}</span>, 24 hours before your booking starts.
          </p>
        )}
      </dl>

      {payments.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-card">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 text-sm">
              <span>
                <span className="font-semibold">{KIND_LABEL[p.kind]}</span>
                <span className="block text-xs text-muted-foreground">
                  {formatStamp(p.created_at)} · {p.method === "gcash" ? "GCash" : "Cash"}{p.reference ? <> · Ref. <span className="tabular">{p.reference}</span></> : null}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span className="tabular font-semibold">{peso(p.amount)}</span>
                <Badge tone={PAYMENT_WORDS[p.status].tone}>{PAYMENT_WORDS[p.status].label}</Badge>
              </span>
            </li>
          ))}
        </ul>
      )}

      {active && (money.balanceToSubmit > 0 || money.damageToSubmit > 0) && (
        <>
          <h2 className="display mt-12 text-2xl md:text-3xl">Send a payment</h2>
          <div className="mt-4 rounded-xl bg-accent p-5 text-accent-foreground">
            <p className="eyebrow opacity-75">GCash</p>
            <p className="tabular mt-2 text-2xl font-semibold">{settings.gcashNumber}</p>
            <p className="text-sm">Account name: <span className="font-semibold">{settings.gcashName}</span></p>
            <p className="mt-2 text-sm opacity-85">Send each amount below as its own GCash payment, then type its reference number.</p>
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {money.balanceToSubmit > 0 && <PayForm token={token} kind="balance" title="Balance" amount={money.balanceToSubmit} />}
            {money.damageToSubmit > 0 && <PayForm token={token} kind="damage_deposit" title="Damage deposit" amount={money.damageToSubmit} note="Refundable after your booking." />}
          </div>
        </>
      )}

      <h2 className="display mt-12 text-2xl md:text-3xl">Where to find us</h2>
      <div className="mt-4 rounded-xl border border-border bg-card p-5">
        <address className="flex gap-3 not-italic"><Pin className="mt-0.5 shrink-0 text-primary" />{site.address}</address>
        <div className="mt-4 flex flex-wrap gap-3">
          <a href={site.mapsHref} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center rounded-full border border-input px-5 text-sm font-semibold hover:bg-muted">Open in Maps</a>
          <a href={site.mobileHref} className="inline-flex h-11 items-center rounded-full border border-input px-5 text-sm font-semibold hover:bg-muted">Call {site.mobile}</a>
        </div>
      </div>

      <h2 className="display mt-12 text-2xl md:text-3xl">House rules</h2>
      <div className="mt-4 rounded-xl border border-border bg-card p-5"><HouseRules compact /></div>
    </div>
  );
}

function PayForm({ token, kind, title, amount, note }: { token: string; kind: "balance" | "damage_deposit"; title: string; amount: number; note?: string }) {
  const id = `reference-${kind}`;
  return (
    <ActionForm action={submitPayment} resetOnSuccess className="rounded-xl border border-border bg-card p-5">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="kind" value={kind} />
      <h3 className="font-semibold">{title}</h3>
      <p className="tabular display mt-1 text-3xl">{peso(amount)}</p>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      <Label htmlFor={id} className="mt-4">GCash reference number</Label>
      <Input id={id} name="reference" inputMode="numeric" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={26} required className="tabular" />
      <SubmitButton className="mt-3 h-12 w-full" pendingText="Sending…">Submit reference</SubmitButton>
    </ActionForm>
  );
}
