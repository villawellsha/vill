import { z } from "zod";
import { all, audit, get, graceMins, run, RuleError, transaction, type Db } from "./db-core";
import { dayOfWeek, eachDate, toMinutes } from "./dates";
import { dateField, optionalText, optionalTime } from "./zod-helpers";

// ── Pure rules ──────────────────────────────────────────────────────────────

/**
 * Late and undertime in minutes (spec 4.1). Lateness at or below the grace
 * period is 0. No time-out means undertime is empty, not zero. Work on a rest
 * day or holiday is recorded with 0 for both.
 */
export function computeLateUndertime(input: {
  timeIn: string;
  timeOut: string | null;
  scheduleIn: string;
  scheduleOut: string;
  graceMins: number;
  workDay: boolean;
}): { late_mins: number; undertime_mins: number | null } {
  if (!input.workDay) return { late_mins: 0, undertime_mins: input.timeOut === null ? null : 0 };
  const late = Math.max(0, toMinutes(input.timeIn) - toMinutes(input.scheduleIn));
  return {
    late_mins: late <= input.graceMins ? 0 : late,
    undertime_mins: input.timeOut === null ? null : Math.max(0, toMinutes(input.scheduleOut) - toMinutes(input.timeOut)),
  };
}

export type DayStatus = "not_employed" | "present" | "on_leave" | "holiday" | "rest_day" | "future" | "no_record" | "absent";

/** The status of one employee on one date (spec 4.2). The first match wins. */
export function dayStatus(input: {
  date: string;
  today: string;
  dateHired: string;
  dateSeparated: string | null;
  hasTimeIn: boolean;
  approvedLeave: boolean;
  isHoliday: boolean;
  isScheduledDay: boolean;
}): DayStatus {
  if (input.date < input.dateHired || (input.dateSeparated !== null && input.date > input.dateSeparated)) return "not_employed";
  if (input.hasTimeIn) return "present";
  if (input.approvedLeave && input.isScheduledDay && !input.isHoliday) return "on_leave";
  if (input.isHoliday) return "holiday";
  if (!input.isScheduledDay) return "rest_day";
  if (input.date > input.today) return "future";
  if (input.date === input.today) return "no_record";
  return "absent";
}

// ── Schedules ───────────────────────────────────────────────────────────────

export type Schedule = { id: number; name: string; time_in: string; time_out: string; work_days: number[]; is_default: number };

export function parseWorkDays(json: string): number[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= 6) : [];
  } catch {
    return [];
  }
}

export async function listSchedules(db: Db): Promise<Schedule[]> {
  return (await all<Omit<Schedule, "work_days"> & { work_days: string }>(db, "SELECT * FROM schedules ORDER BY is_default DESC, lower(name), id")).map((s) => ({
    ...s,
    work_days: parseWorkDays(s.work_days),
  }));
}

export const scheduleMap = async (db: Db) => new Map((await listSchedules(db)).map((s) => [s.id, s]));

// ── The status grid: every employee, every date in a range ──────────────────

export type DayInfo = {
  status: DayStatus;
  /** A scheduled work day that is not a holiday. */
  workDay: boolean;
  time_in: string | null;
  time_out: string | null;
  late_mins: number;
  undertime_mins: number | null;
  /** Present with no time-out. */
  incomplete: boolean;
  note: string | null;
  updated_at: string | null;
  leaveType: string | null;
  leavePaid: boolean | null;
  /** A pending request covers this date (shown outlined on the calendar). */
  pendingLeave: boolean;
  holidayName: string | null;
};

type GridEmployee = { id: number; schedule_id: number; date_hired: string; date_separated: string | null };

/**
 * One source of truth for statuses, used by the attendance grid, the profile,
 * the dashboard and the monthly report.
 */
export async function statusGrid(
  db: Db,
  range: { from: string; to: string; today: string; employeeIds?: number[] },
): Promise<Map<number, Map<string, DayInfo>>> {
  const { from, to, today } = range;
  let employees = await all<GridEmployee>(db, "SELECT id, schedule_id, date_hired, date_separated FROM employees ORDER BY id");
  if (range.employeeIds) {
    const wanted = new Set(range.employeeIds);
    employees = employees.filter((e) => wanted.has(e.id));
  }
  const schedules = await scheduleMap(db);
  const holidays = new Map((await all<{ date: string; name: string }>(db, "SELECT date, name FROM holidays WHERE date BETWEEN $1 AND $2", from, to)).map((h) => [h.date, h.name]));

  type Rec = { employee_id: number; date: string; time_in: string | null; time_out: string | null; late_mins: number; undertime_mins: number | null; note: string | null; updated_at: string };
  const records = new Map<string, Rec>();
  for (const r of await all<Rec>(db, "SELECT employee_id, date, time_in, time_out, late_mins, undertime_mins, note, updated_at FROM attendance WHERE date BETWEEN $1 AND $2", from, to)) {
    records.set(`${r.employee_id}|${r.date}`, r);
  }

  type Leave = { employee_id: number; date_from: string; date_to: string; status: string; name: string; paid: number };
  const leaves = new Map<number, Leave[]>();
  for (const l of await all<Leave>(
    db,
    `SELECT l.employee_id, l.date_from, l.date_to, l.status, t.name, t.paid FROM leave_requests l JOIN leave_types t ON t.id = l.leave_type_id
     WHERE l.status IN ('approved', 'pending') AND l.date_from <= $1 AND l.date_to >= $2`,
    to,
    from,
  )) {
    (leaves.get(l.employee_id) ?? leaves.set(l.employee_id, []).get(l.employee_id)!).push(l);
  }

  const dates = eachDate(from, to);
  const grid = new Map<number, Map<string, DayInfo>>();
  for (const e of employees) {
    const workDays = schedules.get(e.schedule_id)?.work_days ?? [];
    const mine = leaves.get(e.id) ?? [];
    const days = new Map<string, DayInfo>();
    for (const date of dates) {
      const record = records.get(`${e.id}|${date}`);
      const holidayName = holidays.get(date) ?? null;
      const isScheduledDay = workDays.includes(dayOfWeek(date));
      const approved = mine.find((l) => l.status === "approved" && l.date_from <= date && l.date_to >= date);
      const pending = mine.some((l) => l.status === "pending" && l.date_from <= date && l.date_to >= date);
      const status = dayStatus({
        date,
        today,
        dateHired: e.date_hired,
        dateSeparated: e.date_separated,
        hasTimeIn: Boolean(record?.time_in),
        approvedLeave: Boolean(approved),
        isHoliday: holidayName !== null,
        isScheduledDay,
      });
      const present = status === "present";
      days.set(date, {
        status,
        workDay: isScheduledDay && holidayName === null,
        time_in: record?.time_in ?? null,
        time_out: record?.time_out ?? null,
        late_mins: present ? (record?.late_mins ?? 0) : 0,
        undertime_mins: present ? (record?.undertime_mins ?? null) : null,
        incomplete: present && !record?.time_out,
        note: record?.note ?? null,
        updated_at: record?.updated_at ?? null,
        leaveType: status === "on_leave" ? approved!.name : null,
        leavePaid: status === "on_leave" ? approved!.paid === 1 : null,
        pendingLeave: pending && status !== "not_employed",
        holidayName,
      });
    }
    grid.set(e.id, days);
  }
  return grid;
}

// ── Saving one record ───────────────────────────────────────────────────────

export const attendanceSchema = z.object({
  employee_id: z.coerce.number().int().positive(),
  date: dateField("Date"),
  time_in: optionalTime("Time in"),
  time_out: optionalTime("Time out"),
  note: optionalText("Note", 200),
});
export type AttendanceInput = z.infer<typeof attendanceSchema>;

type EmployeeDates = { id: number; employee_no: string; schedule_id: number; date_hired: string; date_separated: string | null };

/** Why a record cannot be saved for this employee and date, or null when it can. */
export function employmentProblem(e: Pick<EmployeeDates, "date_hired" | "date_separated">, date: string): string | null {
  if (date < e.date_hired) return `is before the date hired (${e.date_hired})`;
  if (e.date_separated && date > e.date_separated) return `is after the separation date (${e.date_separated})`;
  return null;
}

/**
 * Adds or replaces the record for one employee and date. Late and undertime
 * are worked out now, from the employee's schedule, and stored. Clearing both
 * times removes the record.
 */
export type SavedAttendance = { late_mins: number; undertime_mins: number | null; removed: boolean };

export function saveAttendance(db: Db, input: AttendanceInput, options: { today: string; source?: "manual" | "csv" }): Promise<SavedAttendance> {
  return transaction(db, (db) => saveAttendanceIn(db, input, options));
}

async function saveAttendanceIn(db: Db, input: AttendanceInput, options: { today: string; source?: "manual" | "csv" }): Promise<SavedAttendance> {
  const employee = await get<EmployeeDates>(db, "SELECT id, employee_no, schedule_id, date_hired, date_separated FROM employees WHERE id = $1", input.employee_id);
  if (!employee) throw new RuleError("That employee no longer exists.");
  if (input.date > options.today) throw new RuleError("Attendance cannot be entered for a future date.");
  const problem = employmentProblem(employee, input.date);
  if (problem) throw new RuleError(`${input.date} ${problem}.`);

  if (!input.time_in && !input.time_out) {
    const removed = (await run(db, "DELETE FROM attendance WHERE employee_id = $1 AND date = $2", employee.id, input.date)).changes;
    if (removed > 0) await audit(db, "edit", "attendance", employee.id, `Cleared attendance of ${employee.employee_no} on ${input.date}`);
    return { late_mins: 0, undertime_mins: null, removed: true };
  }
  if (!input.time_in) throw new RuleError("Enter a time-in before a time-out.");
  if (input.time_out && toMinutes(input.time_out) <= toMinutes(input.time_in)) throw new RuleError("Time-out must be later than time-in.");

  const schedule = (await scheduleMap(db)).get(employee.schedule_id);
  if (!schedule) throw new RuleError("This employee has no work schedule.");
  const isHoliday = Boolean(await get(db, "SELECT 1 AS x FROM holidays WHERE date = $1", input.date));
  const computed = computeLateUndertime({
    timeIn: input.time_in,
    timeOut: input.time_out,
    scheduleIn: schedule.time_in,
    scheduleOut: schedule.time_out,
    graceMins: await graceMins(db),
    workDay: schedule.work_days.includes(dayOfWeek(input.date)) && !isHoliday,
  });
  await upsertAttendance(db, [[employee.id, input.date, input.time_in, input.time_out, computed.late_mins, computed.undertime_mins, options.source ?? "manual", input.note, new Date().toISOString()]]);
  await audit(db, "edit", "attendance", employee.id, `Saved attendance of ${employee.employee_no} on ${input.date}`);
  return { ...computed, removed: false };
}

/** One attendance row in column order: employee, date, in, out, late, undertime, source, note, updated_at. */
export type AttendanceValues = [number, string, string | null, string | null, number, number | null, "manual" | "csv", string | null, string];

/**
 * Adds or replaces attendance rows, a few hundred per statement so a big
 * import is not one round trip per row. No two rows may share an employee and date.
 */
export async function upsertAttendance(db: Db, rows: AttendanceValues[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const values = batch.map((_, r) => `(${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => `$${r * 9 + c}`).join(", ")})`);
    await run(
      db,
      `INSERT INTO attendance (employee_id, date, time_in, time_out, late_mins, undertime_mins, source, note, updated_at)
       VALUES ${values.join(", ")}
       ON CONFLICT (employee_id, date) DO UPDATE SET
         time_in = excluded.time_in, time_out = excluded.time_out, late_mins = excluded.late_mins,
         undertime_mins = excluded.undertime_mins, source = excluded.source, note = excluded.note, updated_at = excluded.updated_at`,
      ...batch.flat(),
    );
  }
}
