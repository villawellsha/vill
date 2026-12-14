import type { Metadata } from "next";
import Link from "next/link";
import { BookingList } from "@/components/admin/booking-list";
import { EmptyState, PageHeader, TextLink } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { listBookings } from "@/lib/repo/bookings";
import { addDays, nowManila } from "@/lib/time";
import { BOOKING_STATUSES } from "@/lib/types";
import { bookingFilterSchema } from "@/lib/validation-admin";

export const metadata: Metadata = { title: "Bookings" };

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" && sp[k] !== "" ? (sp[k] as string) : undefined);
  const f = bookingFilterSchema.parse({ status: one("status"), kind: one("kind"), from: one("from"), to: one("to"), q: one("q") });
  const filtered = Boolean(f.status || f.kind || f.from || f.to || f.q);
  const bookings = await listBookings({
    status: f.status,
    kind: f.kind,
    from: f.from,
    to: f.to ? addDays(f.to, 1) : undefined,
    search: f.q,
  });

  return (
    <>
      <PageHeader title="Bookings" description={`${bookings.length} ${bookings.length === 1 ? "booking" : "bookings"}${filtered ? " match" : ""}`}>
        <Button asChild>
          <Link href="/admin/bookings/new">New booking</Link>
        </Button>
      </PageHeader>

      <form method="get" className="mb-6 grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6" role="search" aria-label="Filter bookings">
        <div className="space-y-1.5 lg:col-span-2">
          <Label htmlFor="q">Search</Label>
          <Input id="q" name="q" type="search" defaultValue={f.q ?? ""} placeholder="Code, name or mobile" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="status">Status</Label>
          <Select id="status" name="status" defaultValue={f.status ?? ""}>
            <option value="">Any</option>
            {BOOKING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="kind">Kind</Label>
          <Select id="kind" name="kind" defaultValue={f.kind ?? ""}>
            <option value="">Any</option>
            <option value="event">Events</option>
            <option value="stay">Stays</option>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="from">From</Label>
          <Input id="from" name="from" type="date" defaultValue={f.from ?? ""} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="to">To</Label>
          <Input id="to" name="to" type="date" defaultValue={f.to ?? ""} />
        </div>
        <div className="flex gap-2 sm:col-span-2 lg:col-span-6">
          <Button type="submit" variant="outline">
            Apply filters
          </Button>
          {filtered ? (
            <Button asChild variant="ghost">
              <Link href="/admin/bookings">Clear</Link>
            </Button>
          ) : null}
        </div>
      </form>

      {bookings.length ? (
        <BookingList bookings={bookings} now={nowManila()} />
      ) : filtered ? (
        <EmptyState title="No bookings match these filters.">
          <TextLink href="/admin/bookings">Clear filters</TextLink>
        </EmptyState>
      ) : (
        <EmptyState title="No bookings yet.">
          <span>Requests from the website appear here.</span>
          <TextLink href="/admin/bookings/new">Add a phone or walk-in booking</TextLink>
        </EmptyState>
      )}
    </>
  );
}
