import { computeLateUndertime, employmentProblem, scheduleMap, upsertAttendance } from "./attendance";
import { parseCsv } from "./csv";
import { all, audit, graceMins, holidaySet, RuleError, transaction, type Db } from "./db-core";
import { dayOfWeek, isDate, toMinutes } from "./dates";

const pad = (n: number | string) => String(n).padStart(2, "0");

/** Accepts YYYY-MM-DD or MM/DD/YYYY. Returns YYYY-MM-DD, or null. */
export function parseFlexibleDate(input: string): string | null {
  const s = input.trim();
  let out: string | null = null;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) out = `${us[3]}-${pad(us[1])}-${pad(us[2])}`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out = s;
  return out && isDate(out) ? out : null;
}

/** Accepts 24-hour HH:MM or 12-hour h:mm AM/PM. Returns HH:MM, or null. */
export function parseFlexibleTime(input: string): string | null {
  const match = input.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp])\.?[Mm]\.?$|^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  let hour: number;
  let minute: number;
  if (match[3]) {
    hour = Number(match[1]);
    minute = Number(match[2]);
    if (hour < 1 || hour > 12) return null;
    const pm = match[3].toLowerCase() === "p";
    hour = (hour % 12) + (pm ? 12 : 0);
  } else {
    hour = Number(match[4]);
    minute = Number(match[5]);
  }
  if (hour > 23 || minute > 59) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

export type ImportRow = {
  line: number;
  employee_id: number;
  date: string;
  time_in: string;
  time_out: string | null;
  late_mins: number;
  undertime_mins: number | null;
};

export type ImportPreview = {
  /** Data rows read from the file (not counting the header). */
  total: number;
  adds: number;
  updates: number;
  /** Earlier rows replaced by a later row for the same employee and date. */
  duplicates: number;
  rejected: { line: number; reason: string }[];
  rows: ImportRow[];
};

const REQUIRED = ["employee_no", "date", "time_in", "time_out"] as const;

/** Reads the file and works out what would happen, without saving anything. */
export async function previewImport(db: Db, text: string, today: string): Promise<ImportPreview> {
  const records = parseCsv(text);
  const header = records[0]?.cells.map((c) => c.toLowerCase().replace(/\s+/g, "_")) ?? [];
  const column = Object.fromEntries(REQUIRED.map((name) => [name, header.indexOf(name)])) as Record<(typeof REQUIRED)[number], number>;
  const missing = REQUIRED.filter((name) => column[name] === -1);
  if (missing.length > 0) {
    throw new RuleError(`The first row must be the header employee_no,date,time_in,time_out. Missing: ${missing.join(", ")}.`);
  }

  const employees = new Map(
    (
      await all<{ id: number; employee_no: string; schedule_id: number; date_hired: string; date_separated: string | null }>(
        db,
        "SELECT id, employee_no, schedule_id, date_hired, date_separated FROM employees ORDER BY id",
      )
    ).map((e) => [e.employee_no.toLowerCase(), e]),
  );
  const schedules = await scheduleMap(db);
  const holidays = await holidaySet(db);
  const grace = await graceMins(db);

  const rejected: ImportPreview["rejected"] = [];
  const valid = new Map<string, ImportRow>();
  let duplicates = 0;

  for (const record of records.slice(1)) {
    const cell = (name: (typeof REQUIRED)[number]) => record.cells[column[name]] ?? "";
    const reject = (reason: string) => rejected.push({ line: record.line, reason });

    const employee = employees.get(cell("employee_no").toLowerCase());
    if (!employee) {
      reject(cell("employee_no") ? `Unknown employee number "${cell("employee_no")}"` : "Missing employee number");
      continue;
    }
    const date = parseFlexibleDate(cell("date"));
    if (!date) {
      reject(`Bad date "${cell("date")}" (use YYYY-MM-DD or MM/DD/YYYY)`);
      continue;
    }
    const timeIn = parseFlexibleTime(cell("time_in"));
    if (!timeIn) {
      reject(cell("time_in") ? `Bad time-in "${cell("time_in")}" (use HH:MM or h:mm AM/PM)` : "Missing time-in");
      continue;
    }
    const timeOut = cell("time_out") === "" ? null : parseFlexibleTime(cell("time_out"));
    if (cell("time_out") !== "" && !timeOut) {
      reject(`Bad time-out "${cell("time_out")}" (use HH:MM or h:mm AM/PM)`);
      continue;
    }
    if (date > today) {
      reject(`Future date ${date}`);
      continue;
    }
    if (timeOut && toMinutes(timeOut) <= toMinutes(timeIn)) {
      reject(`Time-out ${timeOut} is not later than time-in ${timeIn}`);
      continue;
    }
    const problem = employmentProblem(employee, date);
    if (problem) {
      reject(`Outside employment dates: ${date} ${problem}`);
      continue;
    }
    const schedule = schedules.get(employee.schedule_id);
    if (!schedule) {
      reject("Employee has no work schedule");
      continue;
    }
    const computed = computeLateUndertime({
      timeIn,
      timeOut,
      scheduleIn: schedule.time_in,
      scheduleOut: schedule.time_out,
      graceMins: grace,
      workDay: schedule.work_days.includes(dayOfWeek(date)) && !holidays.has(date),
    });
    const key = `${employee.id}|${date}`;
    if (valid.has(key)) duplicates++;
    // The last row for an employee and date wins.
    valid.set(key, { line: record.line, employee_id: employee.id, date, time_in: timeIn, time_out: timeOut, ...computed });
  }

  const rows = [...valid.values()];
  const existing = new Set<string>();
  if (rows.length > 0) {
    const dates = rows.map((r) => r.date).sort();
    for (const r of await all<{ employee_id: number; date: string }>(db, "SELECT employee_id, date FROM attendance WHERE date BETWEEN $1 AND $2", dates[0], dates[dates.length - 1])) {
      existing.add(`${r.employee_id}|${r.date}`);
    }
  }
  const updates = rows.filter((r) => existing.has(`${r.employee_id}|${r.date}`)).length;
  return { total: Math.max(0, records.length - 1), adds: rows.length - updates, updates, duplicates, rejected, rows };
}

/** Saves every valid row in one transaction. An existing record is replaced. */
export function commitImport(db: Db, text: string, today: string): Promise<Omit<ImportPreview, "rows">> {
  // Read and written under the same lock, so the counts describe what was saved.
  return transaction(db, async (db) => {
    const { rows, ...summary } = await previewImport(db, text, today);
    const now = new Date().toISOString();
    await upsertAttendance(db, rows.map((r) => [r.employee_id, r.date, r.time_in, r.time_out, r.late_mins, r.undertime_mins, "csv", null, now]));
    await audit(db, "import", "attendance", null, `Imported attendance CSV: ${summary.adds} added, ${summary.updates} updated, ${summary.rejected.length} rejected`);
    return summary;
  });
}
