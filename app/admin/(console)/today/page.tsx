import { PageTitle } from "@/components/admin-ui";
import { StatusBadge } from "@/components/status";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/table";
import { nearBookings, type NearBooking } from "@/lib/admin";
import { requireUser } from "@/lib/auth";
import { formatDate, formatSpan } from "@/lib/dates";
import { getDb } from "@/lib/db";

export const metadata = { title: "Today and tomorrow" };

/** The whole of the Staff role's view: read-only, with no payment details (SPEC-07 section 5). */
export default async function TodayPage() {
  await requireUser();
  const near = await nearBookings(await getDb());
  const days: [string, string, NearBooking[]][] = [["Today", near.dates.today, near.today], ["Tomorrow", near.dates.tomorrow, near.tomorrow]];
  return (
    <>
      <PageTitle title="Today and tomorrow" />
      <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        {days.map(([label, date, list]) => (
          <Card key={label}>
            <CardHeader><CardTitle>{label} · {formatDate(date)}</CardTitle></CardHeader>
            {list.length === 0 ? (
              <EmptyState title="No bookings">Nothing is booked for this day.</EmptyState>
            ) : (
              <ul className="divide-y divide-border">
                {list.map((b) => (
                  <li key={b.code} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3">
                    <span className="min-w-0">
                      <span className="font-semibold">{b.package}</span> <span className="tabular text-xs text-muted-foreground">{b.code}</span>
                      <span className="tabular block text-sm">{formatSpan(b.start_at, b.end_at)}</span>
                      <span className="block text-sm text-muted-foreground">{b.guest} · {b.guests} guests{b.occasion ? ` · ${b.occasion}` : ""}</span>
                      {b.note && <span className="mt-1 block rounded-md bg-muted px-2 py-1 text-sm"><span className="text-xs font-semibold text-muted-foreground">Guest&apos;s note: </span>{b.note}</span>}
                    </span>
                    <StatusBadge status={b.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">This view is read-only. For changes or payments, please ask the manager.</p>
    </>
  );
}
