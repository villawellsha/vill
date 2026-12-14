import Link from "next/link";
import { addMonths, fmtDate, fmtMonth, monthGrid, WEEKDAY_NAMES } from "@/lib/time";
import { cn } from "@/lib/utils";

/** Month view of one package's availability. Unavailable days are greyed out. */
export function AvailabilityCalendar({
  month,
  unavailable,
  today,
  monthHref,
  dayHref,
  minMonth,
}: {
  month: string;
  unavailable: string[];
  today: string;
  monthHref: (month: string) => string;
  dayHref: (date: string) => string;
  minMonth: string;
}) {
  const taken = new Set(unavailable);
  const prev = addMonths(month, -1);
  const navClass = "flex min-h-11 min-w-11 items-center justify-center rounded-md border px-3 font-medium hover:bg-muted";
  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        {prev >= minMonth ? (
          <Link href={monthHref(prev)} scroll={false} className={navClass} aria-label={`Previous month, ${fmtMonth(prev)}`}>
            ←
          </Link>
        ) : (
          <span className="min-w-11" />
        )}
        <p className="text-lg font-semibold" aria-live="polite">
          {fmtMonth(month)}
        </p>
        <Link href={monthHref(addMonths(month, 1))} scroll={false} className={navClass} aria-label={`Next month, ${fmtMonth(addMonths(month, 1))}`}>
          →
        </Link>
      </div>
      <table className="w-full table-fixed border-separate border-spacing-1 text-center">
        <caption className="sr-only">Availability for {fmtMonth(month)}</caption>
        <thead>
          <tr>
            {WEEKDAY_NAMES.map((d) => (
              <th key={d} scope="col" className="pb-1 text-sm font-medium text-muted-foreground">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(month).map((week, i) => (
            <tr key={i}>
              {week.map((date, j) => {
                if (!date) return <td key={j} />;
                const day = Number(date.slice(8));
                const off = taken.has(date);
                return (
                  <td key={j} className="p-0">
                    {off ? (
                      <span
                        aria-label={`${fmtDate(date)}, not available`}
                        className="flex aspect-square min-h-11 w-full items-center justify-center rounded-md bg-muted text-muted-foreground/60 line-through"
                      >
                        {day}
                      </span>
                    ) : (
                      <Link
                        href={dayHref(date)}
                        aria-label={`${fmtDate(date)}, available. Check this date`}
                        className={cn(
                          "flex aspect-square min-h-11 w-full items-center justify-center rounded-md border bg-card font-medium transition-colors hover:border-accent hover:bg-accent-soft",
                          date === today && "border-accent",
                        )}
                      >
                        {day}
                      </Link>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        <span className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-4 rounded border bg-card" /> Available
        </span>
        <span className="flex items-center gap-2">
          <span aria-hidden className="inline-block size-4 rounded bg-muted" /> Not available
        </span>
      </p>
    </div>
  );
}
