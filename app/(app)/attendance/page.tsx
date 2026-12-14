import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { DayStatusBadges } from "@/components/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { scheduleMap, statusGrid } from "@/lib/attendance";
import { addDays, formatDate, isDate, manilaToday, weekdayShort } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { get } from "@/lib/db-core";
import { listEmployees, referenceLists } from "@/lib/employees";
import { formatMins, fullName } from "@/lib/format";
import { AttendanceRowCells } from "./attendance-row";
import { ImportPanel } from "./import-panel";

export const metadata = { title: "Attendance" };

export default async function AttendancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const db = await getDb();
  const today = manilaToday();
  const date = sp.date && isDate(sp.date) ? sp.date : today;
  const departmentId = Number(sp.department) || undefined;
  const { departments } = await referenceLists(db);
  const schedules = await scheduleMap(db);

  // One row per person employed on this date, including anyone who has since resigned.
  const employees = (await listEmployees(db, { status: "all", departmentId })).filter(
    (e) => e.date_hired <= date && (!e.date_separated || e.date_separated >= date),
  );
  const grid = await statusGrid(db, { from: date, to: date, today, employeeIds: employees.map((e) => e.id) });
  const holiday = await get<{ name: string }>(db, "SELECT name FROM holidays WHERE date = $1", date);
  const future = date > today;
  const href = (d: string) => `/attendance?date=${d}${departmentId ? `&department=${departmentId}` : ""}`;

  return (
    <>
      <PageHeader title="Attendance" description={`${formatDate(date)}${date === today ? " · today" : ""}${holiday ? ` · Holiday: ${holiday.name}` : ""}`}>
        <ImportPanel />
      </PageHeader>

      <Card>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Link href={href(addDays(date, -1))} className={buttonVariants({ variant: "outline" })}>
            ← Previous day
          </Link>
          <form method="get" className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor="date">Date</Label>
              <Input id="date" name="date" type="date" defaultValue={date} className="w-auto" />
            </div>
            <div>
              <Label htmlFor="department">Department</Label>
              <Select id="department" name="department" defaultValue={departmentId ?? ""} className="w-auto">
                <option value="">All departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" variant="outline">
              Go
            </Button>
          </form>
          <Link href={href(addDays(date, 1))} className={buttonVariants({ variant: "outline" })}>
            Next day →
          </Link>
          {date !== today && (
            <Link href={href(today)} className={buttonVariants({ variant: "ghost" })}>
              Today
            </Link>
          )}
        </div>

        {future && (
          <p className="border-b border-border bg-muted px-4 py-2 text-sm text-muted-foreground">
            This date is in the future, so times cannot be entered yet.
          </p>
        )}

        {employees.length === 0 ? (
          <EmptyState title="No one was employed on this date.">
            <Link href="/employees/new" className={buttonVariants({ size: "sm" })}>
              Add an employee
            </Link>
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th sticky>Employee</Th>
                <Th>Schedule</Th>
                <Th>Time in</Th>
                <Th>Time out</Th>
                <Th>
                  <span className="sr-only">Save</span>
                </Th>
                <Th>Late</Th>
                <Th>Undertime</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => {
                const day = grid.get(e.id)!.get(date)!;
                const schedule = schedules.get(e.schedule_id);
                return (
                  <tr key={e.id}>
                    <Td sticky>
                      <Link href={`/employees/${e.id}?tab=attendance&month=${date.slice(0, 7)}`} className="text-primary underline underline-offset-4">
                        {fullName(e)}
                      </Link>
                      <span className="block text-xs font-normal text-muted-foreground">{e.employee_no}</span>
                    </Td>
                    <Td className="whitespace-nowrap text-xs">
                      <span className="tabular block">
                        {schedule?.time_in}–{schedule?.time_out}
                      </span>
                      <span className="text-muted-foreground">{schedule?.work_days.map(weekdayShort).join(" ")}</span>
                    </Td>
                    <AttendanceRowCells
                      key={date}
                      employeeId={e.id}
                      date={date}
                      name={`${e.first_name} ${e.last_name}`}
                      timeIn={day.time_in}
                      timeOut={day.time_out}
                      editable={!future}
                    />
                    <Td className="tabular whitespace-nowrap">{day.status === "present" ? formatMins(day.late_mins) : ""}</Td>
                    <Td className="tabular whitespace-nowrap">{day.status === "present" ? formatMins(day.undertime_mins) : ""}</Td>
                    <Td>
                      <DayStatusBadges day={day} compact />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      <p className="mt-3 text-sm text-muted-foreground">
        Late and undertime are worked out when a row is saved, from the employee&rsquo;s schedule on that date. Clear both times and save to remove a record.
      </p>
    </>
  );
}
