import { z } from "zod";
import { listSchedules } from "./attendance";
import { all, audit, get, run, RuleError, setSetting, transaction, type Db } from "./db-core";
import { toMinutes } from "./dates";
import { dateField, requiredText, timeField } from "./zod-helpers";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const count = (db: Db, sql: string, id: number) => get<{ n: number }>(db, sql, id)?.n ?? 0;

function unique(db: Db, table: string, column: string, value: string, exceptId: number, label: string) {
  if (get(db, `SELECT id FROM ${table} WHERE ${column} = ? COLLATE NOCASE AND id <> ?`, value, exceptId)) {
    throw new RuleError(`There is already a ${label} called "${value}".`);
  }
}

// ── Company and lateness ────────────────────────────────────────────────────

export const generalSchema = z.object({
  company_name: requiredText("Company name", 100),
  late_grace_mins: z.coerce.number({ message: "Grace period: enter a number of minutes." }).int("Grace period: enter whole minutes.").min(0, "Grace period cannot be negative.").max(120, "Grace period: 120 minutes at most."),
});

export function saveGeneral(db: Db, input: z.infer<typeof generalSchema>): void {
  setSetting(db, "company_name", input.company_name);
  setSetting(db, "late_grace_mins", String(input.late_grace_mins));
  audit(db, "edit", "settings", null, `Company name "${input.company_name}", grace period ${input.late_grace_mins} min`);
}

// ── Departments and positions ───────────────────────────────────────────────

export const nameSchema = z.object({ name: requiredText("Name", 80) });

type Simple = { table: "departments" | "positions"; column: "name" | "title"; fk: "department_id" | "position_id"; label: string };
const DEPARTMENT: Simple = { table: "departments", column: "name", fk: "department_id", label: "department" };
const POSITION: Simple = { table: "positions", column: "title", fk: "position_id", label: "position" };

export type NamedRow = { id: number; name: string; in_use: number };

function listSimple(db: Db, kind: Simple): NamedRow[] {
  return all<NamedRow>(
    db,
    `SELECT x.id, x.${kind.column} AS name, (SELECT COUNT(*) FROM employees e WHERE e.${kind.fk} = x.id) AS in_use
     FROM ${kind.table} x ORDER BY x.${kind.column} COLLATE NOCASE`,
  );
}

function saveSimple(db: Db, kind: Simple, id: number | null, name: string): void {
  unique(db, kind.table, kind.column, name, id ?? 0, kind.label);
  if (id === null) {
    const created = run(db, `INSERT INTO ${kind.table} (${kind.column}) VALUES (?)`, name);
    audit(db, "create", kind.label, created.id, `Added ${kind.label} "${name}"`);
  } else {
    if (run(db, `UPDATE ${kind.table} SET ${kind.column} = ? WHERE id = ?`, name, id).changes === 0) throw new RuleError(`That ${kind.label} no longer exists.`);
    audit(db, "edit", kind.label, id, `Renamed ${kind.label} to "${name}"`);
  }
}

function deleteSimple(db: Db, kind: Simple, id: number): void {
  const employees = count(db, `SELECT COUNT(*) AS n FROM employees WHERE ${kind.fk} = ?`, id);
  const history = count(db, `SELECT COUNT(*) AS n FROM position_history WHERE ${kind.fk} = ?`, id);
  if (employees > 0 || history > 0) {
    const users = [employees > 0 && plural(employees, "employee"), history > 0 && plural(history, "position history entry").replace("entrys", "entries")].filter(Boolean).join(" and ");
    throw new RuleError(`This ${kind.label} cannot be deleted: it is used by ${users}.`);
  }
  run(db, `DELETE FROM ${kind.table} WHERE id = ?`, id);
  audit(db, "edit", kind.label, id, `Deleted a ${kind.label}`);
}

export const listDepartments = (db: Db) => listSimple(db, DEPARTMENT);
export const listPositions = (db: Db) => listSimple(db, POSITION);
export const saveDepartment = (db: Db, id: number | null, name: string) => saveSimple(db, DEPARTMENT, id, name);
export const savePosition = (db: Db, id: number | null, name: string) => saveSimple(db, POSITION, id, name);
export const deleteDepartment = (db: Db, id: number) => deleteSimple(db, DEPARTMENT, id);
export const deletePosition = (db: Db, id: number) => deleteSimple(db, POSITION, id);

// ── Work schedules ──────────────────────────────────────────────────────────

export const scheduleSchema = z
  .object({
    name: requiredText("Schedule name", 60),
    time_in: timeField("Start time"),
    time_out: timeField("End time"),
    work_days: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one work day."),
    is_default: z.boolean(),
  })
  .refine((s) => toMinutes(s.time_out) > toMinutes(s.time_in), "The end time must be later than the start time. Schedules cannot cross midnight.");
export type ScheduleInput = z.infer<typeof scheduleSchema>;

export function schedulesWithUse(db: Db) {
  return listSchedules(db).map((s) => ({ ...s, in_use: count(db, "SELECT COUNT(*) AS n FROM employees WHERE schedule_id = ?", s.id) }));
}

export function saveSchedule(db: Db, id: number | null, input: ScheduleInput): void {
  transaction(db, () => {
    const days = JSON.stringify([...new Set(input.work_days)].sort());
    const existing = listSchedules(db);
    // There is always exactly one default schedule.
    const current = id === null ? undefined : existing.find((s) => s.id === id);
    if (id !== null && !current) throw new RuleError("That schedule no longer exists.");
    const makeDefault = input.is_default || existing.length === 0;
    if (current?.is_default && !input.is_default) throw new RuleError("One schedule must be the default. Make another schedule the default instead.");
    if (makeDefault) run(db, "UPDATE schedules SET is_default = 0");
    if (id === null) {
      const created = run(db, "INSERT INTO schedules (name, time_in, time_out, work_days, is_default) VALUES (?, ?, ?, ?, ?)", input.name, input.time_in, input.time_out, days, makeDefault ? 1 : 0);
      audit(db, "create", "schedule", created.id, `Added schedule "${input.name}" ${input.time_in} to ${input.time_out}`);
    } else {
      run(db, "UPDATE schedules SET name = ?, time_in = ?, time_out = ?, work_days = ?, is_default = ? WHERE id = ?", input.name, input.time_in, input.time_out, days, makeDefault ? 1 : 0, id);
      audit(db, "edit", "schedule", id, `Edited schedule "${input.name}" ${input.time_in} to ${input.time_out}`);
    }
  });
}

export function deleteSchedule(db: Db, id: number): void {
  const schedule = listSchedules(db).find((s) => s.id === id);
  if (!schedule) throw new RuleError("That schedule no longer exists.");
  const employees = count(db, "SELECT COUNT(*) AS n FROM employees WHERE schedule_id = ?", id);
  if (employees > 0) throw new RuleError(`This schedule cannot be deleted: it is used by ${plural(employees, "employee")}.`);
  if (schedule.is_default) throw new RuleError("The default schedule cannot be deleted. Make another schedule the default first.");
  run(db, "DELETE FROM schedules WHERE id = ?", id);
  audit(db, "edit", "schedule", id, `Deleted schedule "${schedule.name}"`);
}

// ── Leave types ─────────────────────────────────────────────────────────────

export const leaveTypeSchema = z.object({
  name: requiredText("Leave type name", 60),
  annual_credits: z
    .string()
    .refine((v) => v === "" || /^\d{1,3}$/.test(v), "Annual credits: enter a whole number of days, or leave it empty for no limit.")
    .transform((v) => (v === "" ? null : Number(v))),
  paid: z.boolean(),
  active: z.boolean(),
});
export type LeaveTypeInput = z.infer<typeof leaveTypeSchema>;

export function leaveTypesWithUse(db: Db) {
  return all<{ id: number; name: string; annual_credits: number | null; paid: number; active: number; in_use: number }>(
    db,
    "SELECT t.*, (SELECT COUNT(*) FROM leave_requests l WHERE l.leave_type_id = t.id) AS in_use FROM leave_types t ORDER BY t.id",
  );
}

export function saveLeaveType(db: Db, id: number | null, input: LeaveTypeInput): void {
  unique(db, "leave_types", "name", input.name, id ?? 0, "leave type");
  if (id === null) {
    const created = run(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES (?, ?, ?, ?)", input.name, input.annual_credits, input.paid ? 1 : 0, input.active ? 1 : 0);
    audit(db, "create", "leave_type", created.id, `Added leave type "${input.name}"`);
  } else {
    const changed = run(db, "UPDATE leave_types SET name = ?, annual_credits = ?, paid = ?, active = ? WHERE id = ?", input.name, input.annual_credits, input.paid ? 1 : 0, input.active ? 1 : 0, id).changes;
    if (changed === 0) throw new RuleError("That leave type no longer exists.");
    audit(db, "edit", "leave_type", id, `Edited leave type "${input.name}"`);
  }
}

export function deleteLeaveType(db: Db, id: number): void {
  const requests = count(db, "SELECT COUNT(*) AS n FROM leave_requests WHERE leave_type_id = ?", id);
  const credits = count(db, "SELECT COUNT(*) AS n FROM leave_credits WHERE leave_type_id = ?", id);
  if (requests > 0 || credits > 0) {
    const users = [requests > 0 && plural(requests, "leave request"), credits > 0 && plural(credits, "edited credit balance")].filter(Boolean).join(" and ");
    throw new RuleError(`This leave type cannot be deleted: it is used by ${users}. Untick "Active" to stop offering it instead.`);
  }
  run(db, "DELETE FROM leave_types WHERE id = ?", id);
  audit(db, "edit", "leave_type", id, "Deleted a leave type");
}

// ── Holidays ────────────────────────────────────────────────────────────────

export const holidaySchema = z.object({ date: dateField("Date"), name: requiredText("Holiday name", 80) });

export function listHolidays(db: Db, year: number) {
  return all<{ id: number; date: string; name: string }>(db, "SELECT id, date, name FROM holidays WHERE date BETWEEN ? AND ? ORDER BY date", `${year}-01-01`, `${year}-12-31`);
}

export function addHoliday(db: Db, input: z.infer<typeof holidaySchema>): void {
  const existing = get<{ name: string }>(db, "SELECT name FROM holidays WHERE date = ?", input.date);
  if (existing) throw new RuleError(`${input.date} is already a holiday (${existing.name}).`);
  const created = run(db, "INSERT INTO holidays (date, name) VALUES (?, ?)", input.date, input.name);
  audit(db, "create", "holiday", created.id, `Added holiday ${input.date} "${input.name}"`);
}

export function deleteHoliday(db: Db, id: number): void {
  const holiday = get<{ date: string; name: string }>(db, "SELECT date, name FROM holidays WHERE id = ?", id);
  if (!holiday) throw new RuleError("That holiday no longer exists.");
  run(db, "DELETE FROM holidays WHERE id = ?", id);
  audit(db, "edit", "holiday", id, `Deleted holiday ${holiday.date} "${holiday.name}"`);
}

export function recentAudit(db: Db, limit = 30) {
  return all<{ id: number; at: string; action: string; entity: string; summary: string }>(db, "SELECT id, at, action, entity, summary FROM audit_log ORDER BY id DESC LIMIT ?", limit);
}
