// What the HR system tells the other suite apps (SPEC-07 sections 6.4 and 6.5).
//
// PRIVACY: salaries, government numbers, birth dates, addresses, mobile numbers
// and email addresses never leave this app. Every query below names its columns
// (never `SELECT *`), and every answer is rebuilt from an explicit list of
// allowed fields before it is returned. tests/suite-staff.test.ts fails if any
// of those details appears in a response.
import { statusGrid } from "./attendance";
import { all, get, type Db } from "./db-core";
import { addDays, dayOfWeek, eachDate, isDate } from "./dates";

const CURRENT = "e.employment_status <> 'resigned'";

// ── Staff list ──────────────────────────────────────────────────────────────

/** The staff list holds exactly these four fields. Nothing else, ever. */
export const STAFF_FIELDS = ["employee_no", "display_name", "department", "position"] as const;
export type StaffEntry = Record<(typeof STAFF_FIELDS)[number], string>;

/** "Maria S.": the first name and the first letter of the last name. */
export function displayName(firstName: string, lastName: string): string {
  const first = firstName.trim().replace(/\s+/g, " ");
  const initial = Array.from(lastName.trim())[0];
  return initial ? `${first} ${initial.toLocaleUpperCase("en")}.` : first;
}

/** Copies the allowed fields and nothing else, whatever the row happens to carry. */
function onlyStaffFields(row: Record<string, unknown>): StaffEntry {
  const out = {} as StaffEntry;
  for (const field of STAFF_FIELDS) out[field] = String(row[field] ?? "");
  return out;
}

/** Current employees only (resigned people are left out), ordered by employee number. */
export async function staffList(db: Db): Promise<StaffEntry[]> {
  const rows = await all<{ employee_no: string; first_name: string; last_name: string; department: string; position: string }>(
    db,
    `SELECT e.employee_no, e.first_name, e.last_name, d.name AS department, p.title AS position
     FROM employees e JOIN departments d ON d.id = e.department_id JOIN positions p ON p.id = e.position_id
     WHERE ${CURRENT} ORDER BY e.employee_no, e.id`,
  );
  return rows.map((row) =>
    onlyStaffFields({ employee_no: row.employee_no, display_name: displayName(row.first_name, row.last_name), department: row.department, position: row.position }),
  );
}

// ── On leave ────────────────────────────────────────────────────────────────

/**
 * Display names of current employees with approved leave covering `date`.
 * Names only: not the kind of leave, not the reason, not the dates.
 */
export async function onLeaveOn(db: Db, date: string): Promise<{ display_name: string }[]> {
  const rows = await all<{ first_name: string; last_name: string }>(
    db,
    `SELECT e.first_name, e.last_name FROM employees e
     WHERE ${CURRENT} AND EXISTS (
       SELECT 1 FROM leave_requests l WHERE l.employee_id = e.id AND l.status = 'approved' AND l.date_from <= $1 AND l.date_to >= $1)
     ORDER BY e.first_name, e.last_name, e.id`,
    date,
  );
  return rows.map((row) => ({ display_name: displayName(row.first_name, row.last_name) }));
}

// ── Summary line for the launcher tile ──────────────────────────────────────

/** "2 leave requests waiting", or "" when none are. */
export async function summaryLine(db: Db): Promise<string> {
  const n =
    (await get<{ n: number }>(db, `SELECT COUNT(*)::int AS n FROM leave_requests l JOIN employees e ON e.id = l.employee_id WHERE l.status = 'pending' AND ${CURRENT}`))?.n ?? 0;
  if (n === 0) return "";
  return n === 1 ? "1 leave request waiting" : `${n} leave requests waiting`;
}

// ── Weekly figures for the dashboard ────────────────────────────────────────

export function isMonday(date: string): boolean {
  return isDate(date) && dayOfWeek(date) === 1;
}

export type WeekKpi = { week: string; complete: boolean; values: { attendance_pct?: number; late_count?: number } };

/**
 * The two HR metrics for the week that starts on `week` (a Monday), counted
 * exactly as the monthly attendance report counts them, for current employees:
 *
 *   attendance_pct  days present ÷ scheduled working days × 100, one decimal.
 *                   A scheduled working day is a day on the person's schedule
 *                   that is not a holiday and falls within their employment;
 *                   a day on approved leave is scheduled and not present.
 *                   Work on a rest day or holiday is in neither number.
 *   late_count      days present on a working day with late minutes above the grace period.
 *
 * Only dates before `today` are counted, so a running week covers the days
 * that are over and answers `complete: false`. A metric that cannot be worked
 * out (no scheduled working day counted yet) is left out, never sent as zero.
 */
export async function weekKpi(db: Db, week: string, today: string): Promise<WeekKpi> {
  const sunday = addDays(week, 6);
  const complete = sunday < today;
  const dates = eachDate(week, sunday).filter((d) => d < today);
  const values: WeekKpi["values"] = {};
  if (dates.length === 0) return { week, complete, values };

  const ids = (await all<{ id: number }>(db, `SELECT e.id FROM employees e WHERE ${CURRENT}`)).map((e) => e.id);
  const grid = await statusGrid(db, { from: week, to: sunday, today, employeeIds: ids });
  let scheduled = 0;
  let present = 0;
  let late = 0;
  for (const days of grid.values()) {
    for (const date of dates) {
      const day = days.get(date)!;
      if (day.status === "not_employed" || !day.workDay) continue;
      scheduled++;
      if (day.status !== "present") continue;
      present++;
      if (day.late_mins > 0) late++;
    }
  }
  if (scheduled > 0) {
    values.attendance_pct = Math.round((present / scheduled) * 1000) / 10;
    values.late_count = late;
  }
  return { week, complete, values };
}
