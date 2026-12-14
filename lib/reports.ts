import { statusGrid } from "./attendance";
import { toCsv, type CsvCell } from "./csv";
import { all, type Db } from "./db-core";
import { eachDate, monthRange } from "./dates";

export const NUMERIC_COLUMNS = [
  "working_days",
  "days_present",
  "days_absent",
  "late_count",
  "late_minutes",
  "undertime_minutes",
  "paid_leave_days",
  "unpaid_leave_days",
  "incomplete_records",
  "rest_day_or_holiday_work_days",
] as const;

export const REPORT_COLUMNS = [
  "employee_no",
  "last_name",
  "first_name",
  "department",
  "position",
  "employment_status",
  "base_monthly_salary",
  ...NUMERIC_COLUMNS,
] as const;

export type ReportRow = {
  employee_id: number;
  employee_no: string;
  last_name: string;
  first_name: string;
  department: string;
  position: string;
  employment_status: string;
  /** Centavos, as in effect on the last day of the month. */
  base_monthly_salary: number;
  working_days: number;
  days_present: number;
  days_absent: number;
  late_count: number;
  late_minutes: number;
  undertime_minutes: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  incomplete_records: number;
  rest_day_or_holiday_work_days: number;
};

/**
 * The payroll handoff (spec section 7): one row per employee who was employed
 * for at least one day of the month, sorted by department then last name.
 * Only dates before today are counted, so the current month runs up to
 * yesterday. For every row: present + absent + paid leave + unpaid leave =
 * working days.
 */
export async function monthlyReport(db: Db, month: string, today: string): Promise<ReportRow[]> {
  const { from, to } = monthRange(month);
  const employees = await all<{
    id: number;
    employee_no: string;
    last_name: string;
    first_name: string;
    department: string;
    position: string;
    employment_status: string;
    base_monthly_salary: number;
  }>(
    db,
    `SELECT e.id, e.employee_no, e.last_name, e.first_name, d.name AS department, p.title AS position, e.employment_status, e.base_monthly_salary
     FROM employees e JOIN departments d ON d.id = e.department_id JOIN positions p ON p.id = e.position_id
     WHERE e.date_hired <= $1 AND (e.date_separated IS NULL OR e.date_separated >= $2)`,
    to,
    from,
  );
  // The salary in effect on the last day of the month, for everyone in one query (newest entry first).
  const salaryAt = new Map<number, number>();
  for (const s of await all<{ employee_id: number; monthly_salary: number }>(
    db,
    "SELECT employee_id, monthly_salary FROM salary_history WHERE effective_date <= $1 ORDER BY employee_id, effective_date DESC, id DESC",
    to,
  )) {
    if (!salaryAt.has(s.employee_id)) salaryAt.set(s.employee_id, s.monthly_salary);
  }
  const grid = await statusGrid(db, { from, to, today, employeeIds: employees.map((e) => e.id) });
  const dates = eachDate(from, to).filter((d) => d < today);

  const rows: ReportRow[] = [];
  for (const e of employees) {
    const row: ReportRow = {
      employee_id: e.id,
      employee_no: e.employee_no,
      last_name: e.last_name,
      first_name: e.first_name,
      department: e.department,
      position: e.position,
      employment_status: e.employment_status,
      base_monthly_salary: salaryAt.get(e.id) ?? e.base_monthly_salary,
      working_days: 0,
      days_present: 0,
      days_absent: 0,
      late_count: 0,
      late_minutes: 0,
      undertime_minutes: 0,
      paid_leave_days: 0,
      unpaid_leave_days: 0,
      incomplete_records: 0,
      rest_day_or_holiday_work_days: 0,
    };
    const days = grid.get(e.id)!;
    for (const date of dates) {
      const day = days.get(date)!;
      if (day.status === "not_employed") continue;
      if (day.status === "present") {
        if (day.incomplete) row.incomplete_records++;
        if (!day.workDay) {
          // Worked on a rest day or holiday: its own column, not days_present.
          row.rest_day_or_holiday_work_days++;
          continue;
        }
      }
      if (!day.workDay) continue;
      row.working_days++;
      if (day.status === "present") {
        row.days_present++;
        if (day.late_mins > 0) {
          row.late_count++;
          row.late_minutes += day.late_mins;
        }
        row.undertime_minutes += day.undertime_mins ?? 0;
      } else if (day.status === "on_leave") {
        if (day.leavePaid) row.paid_leave_days++;
        else row.unpaid_leave_days++;
      } else {
        row.days_absent++;
      }
    }
    rows.push(row);
  }

  return rows.sort((a, b) => a.department.localeCompare(b.department) || a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
}

export function reportTotals(rows: ReportRow[]): Record<(typeof NUMERIC_COLUMNS)[number], number> {
  const totals = Object.fromEntries(NUMERIC_COLUMNS.map((c) => [c, 0])) as Record<(typeof NUMERIC_COLUMNS)[number], number>;
  for (const row of rows) for (const column of NUMERIC_COLUMNS) totals[column] += row[column];
  return totals;
}

/** The CSV file for Excel: BOM, CRLF, formulas neutralised, leading zeros kept, and a TOTAL row. */
export function reportCsv(rows: ReportRow[]): string {
  const lines: CsvCell[][] = [[...REPORT_COLUMNS]];
  for (const r of rows) {
    lines.push([
      { excelText: r.employee_no },
      r.last_name,
      r.first_name,
      r.department,
      r.position,
      r.employment_status,
      (r.base_monthly_salary / 100).toFixed(2),
      ...NUMERIC_COLUMNS.map((c) => r[c]),
    ]);
  }
  const totals = reportTotals(rows);
  lines.push(["TOTAL", "", "", "", "", "", "", ...NUMERIC_COLUMNS.map((c) => totals[c])]);
  return toCsv(lines);
}
