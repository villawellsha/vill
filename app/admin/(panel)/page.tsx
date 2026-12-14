import type { Metadata } from "next";
import Link from "next/link";
import { BookingList } from "@/components/admin/booking-list";
import { EmptyState, PageHeader, TextLink } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { listBookings } from "@/lib/repo/bookings";
import { countNewInquiries } from "@/lib/repo/inquiries";
import { addDays, addMonths, dateOf, eachDate, fmtDate, fmtMonth, fmtTime, monthOf, nowManila, timeOf } from "@/lib/time";
import { BLOCKING_STATUSES, type BookingRow } from "@/lib/types";

export const metadata: Metadata = { title: "Dashboard" };

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-sans text-lg font-semibold">
        {title}
        {count != null ? <span className="ml-2 text-base font-normal text-muted-foreground">{count}</span> : null}
      </h2>
      {children}
    </section>
  );
}

export default async function Dashboard() {
  const now = nowManila();
  const today = dateOf(now);
  const month = monthOf(today);
  const all = await listBookings();
  const live = all.filter((b) => BLOCKING_STATUSES.includes(b.status));

  const todays = live.flatMap((b): { b: BookingRow; what: string; at: string }[] => {
    const out = [];
    if (b.kind === "event" && dateOf(b.start_at) <= today && dateOf(b.end_at) >= today) {
      out.push({ b, what: "Event", at: `${fmtTime(timeOf(b.start_at))} – ${fmtTime(timeOf(b.end_at))}` });
    }
    if (b.kind === "stay" && dateOf(b.start_at) === today) out.push({ b, what: "Check-in", at: fmtTime(timeOf(b.start_at)) });
    if (b.kind === "stay" && dateOf(b.end_at) === today) out.push({ b, what: "Check-out", at: fmtTime(timeOf(b.end_at)) });
    return out;
  });
  const weekEnd = addDays(today, 7);
  const upcoming = live.filter((b) => dateOf(b.start_at) > today && dateOf(b.start_at) <= weekEnd);
  const pending = all.filter((b) => b.status === "pending").sort((a, b) => a.created_at.localeCompare(b.created_at));
  const unpaid = all.filter((b) => b.status === "confirmed" && b.paid < b.deposit_due);
  const newInquiries = await countNewInquiries();

  // Distinct dates this month touched by a booking that holds the venue.
  const booked = new Set<string>();
  for (const b of live) {
    for (const d of eachDate(dateOf(b.start_at), addDays(dateOf(b.end_at), 1))) if (monthOf(d) === month) booked.add(d);
  }
  const daysInMonth = eachDate(`${month}-01`, `${addMonths(month, 1)}-01`).length;

  return (
    <>
      <PageHeader title="Dashboard" description={fmtDate(today)}>
        <Button asChild>
          <Link href="/admin/bookings/new">New booking</Link>
        </Button>
      </PageHeader>

      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Pending requests", value: pending.length, href: "/admin/bookings?status=pending" },
          { label: "New inquiries", value: newInquiries, href: "/admin/inquiries?status=new" },
          { label: "Deposits not yet paid", value: unpaid.length, href: "#unpaid" },
          { label: `Booked days, ${fmtMonth(month)}`, value: `${booked.size} of ${daysInMonth}`, href: `/admin/calendar?month=${month}` },
        ].map((s) => (
          <Link key={s.label} href={s.href} className="rounded-lg border bg-card p-4 hover:bg-muted">
            <span className="block text-2xl font-semibold">{s.value}</span>
            <span className="block text-sm text-muted-foreground">{s.label}</span>
          </Link>
        ))}
      </div>

      <div className="space-y-8">
        <Section title="Today">
          {todays.length ? (
            <ul className="divide-y rounded-lg border bg-card">
              {todays.map(({ b, what, at }) => (
                <li key={`${b.id}-${what}`}>
                  <Link href={`/admin/bookings/${b.id}`} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted">
                    <span className="w-24 font-medium">{what}</span>
                    <span className="w-40 text-sm text-muted-foreground">{at}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {b.guest_name} · {b.package_name} · {b.pax} guests
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing at the villa today.">
              <TextLink href="/admin/calendar">Open the calendar</TextLink>
            </EmptyState>
          )}
        </Section>

        <Section title="Next 7 days" count={upcoming.length}>
          {upcoming.length ? (
            <BookingList bookings={upcoming} now={now} />
          ) : (
            <EmptyState title="No confirmed bookings in the next 7 days.">
              <TextLink href="/admin/bookings/new">Add a booking</TextLink>
            </EmptyState>
          )}
        </Section>

        <Section title="Pending requests that need an answer" count={pending.length}>
          {pending.length ? (
            <>
              <p className="text-sm text-muted-foreground">
                Pending requests do not hold the date. “Expiring” means the guest has waited more than 48 hours.
              </p>
              <BookingList bookings={pending} now={now} />
            </>
          ) : (
            <EmptyState title="No requests waiting. You are all caught up." />
          )}
        </Section>

        <section id="unpaid" className="scroll-mt-6 space-y-3">
          <h2 className="font-sans text-lg font-semibold">
            Confirmed, deposit not yet paid
            <span className="ml-2 text-base font-normal text-muted-foreground">{unpaid.length}</span>
          </h2>
          {unpaid.length ? (
            <BookingList bookings={unpaid} now={now} />
          ) : (
            <EmptyState title="Every confirmed booking has its deposit." />
          )}
        </section>

        <Card>
          <CardHeader>
            <CardTitle>New inquiries</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <p>
              {newInquiries === 0
                ? "No new messages, consultation or quote requests."
                : `${newInquiries} new ${newInquiries === 1 ? "inquiry is" : "inquiries are"} waiting for a reply.`}
            </p>
            <Button asChild variant="outline">
              <Link href="/admin/inquiries">Open inbox</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
