import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { addMonths, formatMonth, isMonth, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { formatPeso } from "@/lib/format";
import { monthlyReport, NUMERIC_COLUMNS, reportTotals } from "@/lib/reports";

export const metadata = { title: "Reports" };

const HEADINGS: Record<(typeof NUMERIC_COLUMNS)[number], string> = {
  working_days: "Working days",
  days_present: "Present",
  days_absent: "Absent",
  late_count: "Times late",
  late_minutes: "Late mins",
  undertime_minutes: "Undertime mins",
  paid_leave_days: "Paid leave",
  unpaid_leave_days: "Unpaid leave",
  incomplete_records: "No time-out",
  rest_day_or_holiday_work_days: "Rest day / holiday work",
};

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const today = manilaToday();
  const thisMonth = today.slice(0, 7);
  const month = sp.month && isMonth(sp.month) ? sp.month : addMonths(thisMonth, today.slice(8) === "01" ? -1 : 0);
  const rows = await monthlyReport(await getDb(), month, today);
  const totals = reportTotals(rows);

  return (
    <>
      <PageHeader title="Reports" description="Monthly attendance summary: the numbers payroll needs." />
      <Card>
        <CardHeader>
          <CardTitle>Attendance summary, {formatMonth(month)}</CardTitle>
          <div className="flex flex-wrap items-end gap-2">
            <form method="get" className="flex items-end gap-2">
              <div>
                <Label htmlFor="month">Month</Label>
                <Input id="month" name="month" type="month" defaultValue={month} className="w-auto" />
              </div>
              <Button type="submit" variant="outline">
                Show
              </Button>
            </form>
            {rows.length > 0 && (
              <a href={`/reports/download?month=${month}`} className={buttonVariants()} download>
                Download CSV
              </a>
            )}
          </div>
        </CardHeader>
        {month === thisMonth && (
          <p className="border-b border-border bg-muted px-4 py-2 text-sm text-muted-foreground">This month is still running, so it is counted up to yesterday.</p>
        )}
        {month > thisMonth && (
          <p className="border-b border-border bg-muted px-4 py-2 text-sm text-muted-foreground">This month has not started, so there is nothing to count yet.</p>
        )}
        {rows.length === 0 ? (
          <EmptyState title={`No one was employed in ${formatMonth(month)}.`}>
            <Link href="/employees/new" className={buttonVariants({ size: "sm" })}>
              Add an employee
            </Link>
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th sticky>Employee</Th>
                <Th>Department</Th>
                <Th>Position</Th>
                <Th>Status</Th>
                <Th className="text-right">Monthly salary</Th>
                {NUMERIC_COLUMNS.map((c) => (
                  <Th key={c} className="text-right">
                    {HEADINGS[c]}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employee_id}>
                  <Td sticky>
                    <Link href={`/employees/${r.employee_id}?tab=attendance&month=${month}`} className="text-primary underline underline-offset-4">
                      {r.last_name}, {r.first_name}
                    </Link>
                    <span className="block text-xs font-normal text-muted-foreground">{r.employee_no}</span>
                  </Td>
                  <Td>{r.department}</Td>
                  <Td>{r.position}</Td>
                  <Td className="capitalize">{r.employment_status}</Td>
                  <Td className="tabular whitespace-nowrap text-right">{formatPeso(r.base_monthly_salary)}</Td>
                  {NUMERIC_COLUMNS.map((c) => (
                    <Td key={c} className="tabular text-right">
                      {r[c]}
                    </Td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <Td sticky className="bg-muted">
                  TOTAL
                </Td>
                <Td colSpan={4} className="bg-muted" />
                {NUMERIC_COLUMNS.map((c) => (
                  <Td key={c} className="tabular bg-muted text-right">
                    {totals[c]}
                  </Td>
                ))}
              </tr>
            </tfoot>
          </Table>
        )}
      </Card>
      <p className="mt-3 text-sm text-muted-foreground">
        For every row, present + absent + paid leave + unpaid leave = working days. Work on a rest day or holiday is counted in its own column. This system
        does not compute pay.
      </p>
    </>
  );
}
