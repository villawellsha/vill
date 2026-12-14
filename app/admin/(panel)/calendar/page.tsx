import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { listBlackouts } from "@/lib/repo/blackouts";
import { listBookings } from "@/lib/repo/bookings";
import {
  WEEKDAY_NAMES,
  addMonths,
  dateOf,
  fmtDate,
  fmtMonth,
  fmtTime,
  isValidMonth,
  monthGrid,
  monthOf,
  timeOf,
  todayManila,
} from "@/lib/time";
import type { Blackout, BookingRow, BookingStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Calendar" };

const CHIP: Partial<Record<BookingStatus, string>> = {
  pending: "bg-[var(--status-pending-bg)] text-[var(--status-pending)]",
  confirmed: "bg-[var(--status-confirmed-bg)] text-[var(--status-confirmed)]",
  ongoing: "bg-[var(--status-ongoing-bg)] text-[var(--status-ongoing)]",
  completed: "bg-[var(--status-done-bg)] text-[var(--status-done)]",
};

/** The part of a booking's window that falls on `date`, e.g. "2:00 PM →" for a check-in day. */
function span(item: { start_at: string; end_at: string }, date: string): string {
  const starts = dateOf(item.start_at) === date;
  const ends = dateOf(item.end_at) === date;
  if (starts && ends) return `${fmtTime(timeOf(item.start_at))}–${fmtTime(timeOf(item.end_at))}`;
  if (starts) return `${fmtTime(timeOf(item.start_at))} →`;
  if (ends) return `→ ${fmtTime(timeOf(item.end_at))}`;
  return "All day";
}
const touches = (item: { start_at: string; end_at: string }, date: string) =>
  dateOf(item.start_at) <= date && dateOf(item.end_at) >= date;

function BookingChip({ b, date, roomy }: { b: BookingRow; date: string; roomy?: boolean }) {
  return (
    <Link
      href={`/admin/bookings/${b.id}`}
      title={`${b.code} · ${b.status} · ${b.package_name}`}
      className={cn("relative block rounded px-1.5 py-1 text-xs leading-tight hover:underline", roomy && "min-h-11 px-2.5 py-1.5 text-sm", CHIP[b.status])}
    >
      <span className="block font-semibold">{span(b, date)}</span>
      <span className="block truncate">{b.guest_name}</span>
      <span className="sr-only">, {b.status}</span>
    </Link>
  );
}

function BlackoutChip({ k, date, roomy }: { k: Blackout; date: string; roomy?: boolean }) {
  return (
    <Link
      href="/admin/packages#blackouts"
      className={cn("hatch block rounded border px-1.5 py-1 text-xs leading-tight text-foreground hover:underline", roomy && "min-h-11 px-2.5 py-1.5 text-sm")}
    >
      <span className="block font-semibold">{span(k, date)}</span>
      <span className="block truncate">Blocked: {k.reason}</span>
    </Link>
  );
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const today = todayManila();
  const month = typeof sp.month === "string" && isValidMonth(sp.month) ? sp.month : monthOf(today);
  const from = `${month}-01`;
  const to = `${addMonths(month, 1)}-01`;
  const bookings = (await listBookings({ from, to })).filter((b) => b.status !== "declined" && b.status !== "cancelled");
  const blackouts = await listBlackouts({ from, to });
  const weeks = monthGrid(month);
  const days = weeks.flat().filter((d): d is string => d !== null);
  const busyDays = days.filter((d) => bookings.some((b) => touches(b, d)) || blackouts.some((k) => touches(k, d)));

  return (
    <>
      <PageHeader title={fmtMonth(month)} description="One venue: every booking and blackout shares this calendar.">
        <Button asChild variant="outline" size="sm">
          <Link href={`/admin/calendar?month=${addMonths(month, -1)}`}>← Previous</Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href="/admin/calendar">Today</Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href={`/admin/calendar?month=${addMonths(month, 1)}`}>Next →</Link>
        </Button>
      </PageHeader>

      <ul className="mb-4 flex flex-wrap gap-x-4 gap-y-2 text-sm" aria-label="Legend">
        {(["pending", "confirmed", "ongoing", "completed"] as const).map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className={cn("inline-block size-4 rounded", CHIP[s])} aria-hidden />
            {s}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="hatch inline-block size-4 rounded border" aria-hidden />
          blackout
        </li>
      </ul>

      {/* Month grid. Scrolls sideways inside its own box on narrow screens. */}
      <div className="relative overflow-x-auto rounded-lg border bg-card" tabIndex={0} role="region" aria-label={`Month grid for ${fmtMonth(month)}`}>
        <table className="w-full min-w-[720px] table-fixed border-collapse">
          <thead>
            <tr>
              {WEEKDAY_NAMES.map((d) => (
                <th key={d} scope="col" className="border-b px-2 py-2 text-left text-xs font-semibold text-muted-foreground">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, i) => (
              <tr key={i}>
                {week.map((date, j) => {
                  if (!date) return <td key={j} className="border-r border-b bg-muted/50 last:border-r-0" />;
                  const dayBookings = bookings.filter((b) => touches(b, date));
                  const dayBlackouts = blackouts.filter((k) => touches(k, date));
                  const empty = dayBookings.length + dayBlackouts.length === 0;
                  return (
                    <td key={j} className={cn("h-28 border-r border-b p-1 align-top last:border-r-0", date === today && "bg-accent-soft")}>
                      <div className="flex items-center justify-between">
                        <span className={cn("px-1 text-sm", date === today ? "font-bold" : "text-muted-foreground")}>
                          {Number(date.slice(8))}
                          {date === today ? <span className="sr-only"> (today)</span> : null}
                        </span>
                        <Link
                          href={`/admin/bookings/new?date=${date}`}
                          aria-label={`New booking on ${fmtDate(date)}`}
                          title="New booking"
                          className="flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          +
                        </Link>
                      </div>
                      <div className="space-y-1">
                        {dayBlackouts.map((k) => (
                          <BlackoutChip key={`k${k.id}`} k={k} date={date} />
                        ))}
                        {dayBookings.map((b) => (
                          <BookingChip key={b.id} b={b} date={date} />
                        ))}
                        {empty ? (
                          <div className="flex flex-col text-xs">
                            <Link href={`/admin/bookings/new?date=${date}`} className="rounded px-1 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                              Add booking
                            </Link>
                            <Link
                              href={`/admin/packages?blackout_date=${date}#blackouts`}
                              className="rounded px-1 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              Block this day
                            </Link>
                          </div>
                        ) : null}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* The same month as a list: easier to read on a phone. */}
      <section className="mt-8 space-y-3">
        <h2 className="font-sans text-lg font-semibold">Day by day</h2>
        {busyDays.length === 0 ? (
          <EmptyState title={`Nothing booked or blocked in ${fmtMonth(month)}.`}>
            <Link href={`/admin/bookings/new?date=${month === monthOf(today) ? today : from}`} className="text-accent underline underline-offset-4">
              Add a booking
            </Link>
            <Link href={`/admin/packages?blackout_date=${from}#blackouts`} className="text-accent underline underline-offset-4">
              Block dates
            </Link>
          </EmptyState>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {busyDays.map((date) => (
              <li key={date} className="flex flex-col gap-2 p-3 sm:flex-row sm:gap-4">
                <span className={cn("w-40 shrink-0 text-sm", date === today && "font-bold")}>{fmtDate(date)}</span>
                <div className="grid min-w-0 flex-1 gap-1.5 sm:grid-cols-2">
                  {blackouts.filter((k) => touches(k, date)).map((k) => (
                    <BlackoutChip key={`k${k.id}`} k={k} date={date} roomy />
                  ))}
                  {bookings.filter((b) => touches(b, date)).map((b) => (
                    <BookingChip key={b.id} b={b} date={date} roomy />
                  ))}
                </div>
                <div className="flex shrink-0 gap-3 text-sm">
                  <Link href={`/admin/bookings/new?date=${date}`} className="flex min-h-11 items-center text-accent underline underline-offset-4 sm:min-h-0">
                    + Booking
                  </Link>
                  <Link
                    href={`/admin/packages?blackout_date=${date}#blackouts`}
                    className="flex min-h-11 items-center text-accent underline underline-offset-4 sm:min-h-0"
                  >
                    + Blackout
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
