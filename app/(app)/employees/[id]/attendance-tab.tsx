import Link from "next/link";
import { DayStatusBadges } from "@/components/status";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { statusGrid } from "@/lib/attendance";
import { addMonths, eachDate, formatMonth, isMonth, monthRange, weekdayShort, dayOfWeek } from "@/lib/dates";
import { getDb } from "@/lib/db";
import type { Employee } from "@/lib/employees";
import { formatMins } from "@/lib/format";

export async function AttendanceTab({ employee, month, today }: { employee: Employee; month?: string; today: string }) {
  const ym = month && isMonth(month) ? month : today.slice(0, 7);
  const { from, to } = monthRange(ym);
  const days = (await statusGrid(await getDb(), { from, to, today, employeeIds: [employee.id] })).get(employee.id)!;
  const list = eachDate(from, to).map((date) => ({ date, day: days.get(date)! }));

  const count = (test: (d: (typeof list)[number]["day"]) => boolean) => list.filter((x) => test(x.day)).length;
  const sum = (pick: (d: (typeof list)[number]["day"]) => number) => list.reduce((total, x) => total + pick(x.day), 0);
  const totals: [string, string | number][] = [
    ["Present", count((d) => d.status === "present")],
    ["Absent", count((d) => d.status === "absent")],
    ["On leave", count((d) => d.status === "on_leave")],
    ["Times late", count((d) => d.late_mins > 0)],
    ["Late", formatMins(sum((d) => d.late_mins)) || "0m"],
    ["Undertime", formatMins(sum((d) => d.undertime_mins ?? 0)) || "0m"],
    ["No time-out", count((d) => d.incomplete)],
  ];
  const href = (m: string) => `/employees/${employee.id}?tab=attendance&month=${m}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{formatMonth(ym)}</CardTitle>
        <div className="flex gap-2">
          <Link href={href(addMonths(ym, -1))} className={buttonVariants({ variant: "outline", size: "sm" })}>
            ← Previous month
          </Link>
          <Link href={href(addMonths(ym, 1))} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Next month →
          </Link>
        </div>
      </CardHeader>
      <dl className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-4 lg:grid-cols-7">
        {totals.map(([label, value]) => (
          <div key={label} className="bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="tabular text-lg font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <Table>
        <thead>
          <tr>
            <Th sticky>Date</Th>
            <Th>Status</Th>
            <Th>Time in</Th>
            <Th>Time out</Th>
            <Th>Late</Th>
            <Th>Undertime</Th>
          </tr>
        </thead>
        <tbody>
          {list.map(({ date, day }) => (
            <tr key={date} className={day.status === "rest_day" || day.status === "holiday" || day.status === "not_employed" ? "bg-muted/40" : undefined}>
              <Td sticky className="tabular whitespace-nowrap">
                <Link href={`/attendance?date=${date}`} className="text-primary underline underline-offset-4">
                  {weekdayShort(dayOfWeek(date))} {Number(date.slice(8))}
                </Link>
              </Td>
              <Td>
                {day.status === "not_employed" ? <span className="text-xs text-muted-foreground">Not employed</span> : <DayStatusBadges day={day} />}
              </Td>
              <Td className="tabular">{day.time_in}</Td>
              <Td className="tabular">{day.time_out}</Td>
              <Td className="tabular">{day.late_mins > 0 ? formatMins(day.late_mins) : ""}</Td>
              <Td className="tabular">{day.undertime_mins ? formatMins(day.undertime_mins) : ""}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}
