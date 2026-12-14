import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { peso } from "@/lib/pricing";
import { getBookingByCode } from "@/lib/repo/bookings";
import { gcashIsSet, getSettings, phones } from "@/lib/site";
import { fmtWindow } from "@/lib/time";

export const metadata: Metadata = { title: "Booking request received", robots: { index: false, follow: false } };

const STATUS_COPY: Record<string, { title: string; lead: string }> = {
  pending: { title: "Request received", lead: "We'll confirm within 24 hours." },
  confirmed: { title: "Your booking is confirmed", lead: "Your date is held for you." },
  ongoing: { title: "Your booking is under way", lead: "Enjoy the villa." },
  completed: { title: "Thank you for staying with us", lead: "This booking is complete." },
  declined: { title: "We could not take this booking", lead: "Message us and we will help you find another date." },
  cancelled: { title: "This booking was cancelled", lead: "Message us if you would like a new date." },
};

export default async function ConfirmationPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^VW-\d{4}-\d{4,}$/.test(code)) notFound();
  const booking = await getBookingByCode(code);
  if (!booking) notFound();
  const settings = await getSettings();
  const copy = STATUS_COPY[booking.status];
  const firstName = booking.guest_name.trim().split(/\s+/)[0];
  const row = "flex items-baseline justify-between gap-4 py-3";
  const gcash = gcashIsSet(settings);

  return (
    <div className="container-page max-w-2xl py-10 md:py-16">
      <p className="text-sm font-semibold uppercase tracking-[0.14em] text-accent">Booking {booking.code}</p>
      <h1 className="mt-2 text-4xl font-medium tracking-tight md:text-5xl">{copy.title}</h1>
      <p className="mt-4 text-xl">
        Thank you, {firstName}. {copy.lead}
        {booking.status === "pending" ? (
          <>
            {" "}
            A {settings.deposit_percent}% deposit via GCash {gcash ? <strong>{settings.gcash_number}</strong> : null} secures your date.
          </>
        ) : null}
      </p>
      {booking.status === "pending" && !gcash ? (
        <p className="mt-3 rounded-md bg-[var(--status-pending-bg)] p-3 text-[var(--status-pending)]">
          We will send the GCash number when we confirm. Please do not send money to any number we have not given you directly.
        </p>
      ) : null}
      {booking.status === "pending" && gcash && settings.gcash_name ? <p className="mt-2 text-muted-foreground">GCash account name: {settings.gcash_name}</p> : null}

      <dl className="mt-8 divide-y rounded-lg border bg-card px-5">
        <div className={row}>
          <dt className="text-muted-foreground">Package</dt>
          <dd className="text-right font-medium">{booking.package_name}</dd>
        </div>
        <div className={row}>
          <dt className="text-muted-foreground">When</dt>
          <dd className="text-right font-medium">{fmtWindow(booking.start_at, booking.end_at)}</dd>
        </div>
        <div className={row}>
          <dt className="text-muted-foreground">Guests</dt>
          <dd className="text-right font-medium">{booking.pax}</dd>
        </div>
        <div className={row}>
          <dt className="text-lg font-semibold">Total</dt>
          <dd className="text-2xl font-semibold">{peso(booking.total)}</dd>
        </div>
        <div className={row}>
          <dt>Deposit due ({settings.deposit_percent}%)</dt>
          <dd className="text-xl font-semibold">{peso(booking.deposit_due)}</dd>
        </div>
      </dl>

      {booking.status === "pending" ? (
        <>
          <h2 className="mt-10 text-2xl font-medium">What happens next</h2>
          <ol className="mt-4 space-y-4">
            {[
              ["We check your date", "The host reviews your request and replies by text or call within 24 hours."],
              ["You pay the deposit", `Send ${peso(booking.deposit_due)} by GCash and message us the reference number with your booking code ${booking.code}.`],
              ["Your date is secured", "Once the deposit is in, the villa is held for you alone. Until then, the date is still open to others."],
              ["Settle the balance", `The remaining ${peso(booking.total - booking.deposit_due)} is paid on or before the day, as agreed with the host.`],
            ].map(([title, body], i) => (
              <li key={title} className="flex gap-4">
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-accent-foreground">
                  {i + 1}
                </span>
                <span>
                  <span className="block font-semibold">{title}</span>
                  <span className="block text-muted-foreground">{body}</span>
                </span>
              </li>
            ))}
          </ol>
        </>
      ) : null}

      <div className="mt-10 rounded-lg bg-muted p-5">
        <p className="font-semibold">Questions about this booking?</p>
        <p className="mt-1 text-muted-foreground">Quote your code {booking.code} when you call or message.</p>
        <ul className="mt-2 flex flex-wrap gap-x-6">
          {phones(settings).map((p) => (
            <li key={p.display}>
              <a href={p.href} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">
                {p.display}
              </a>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          {settings.facebook_url ? (
            <Button asChild variant="accent">
              <a href={settings.facebook_url} target="_blank" rel="noopener noreferrer">
                Message us on Facebook
              </a>
            </Button>
          ) : null}
          <Button asChild variant="outline">
            <Link href="/">Back to home</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
