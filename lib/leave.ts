import { z } from "zod";
import { parseWorkDays } from "./attendance";
import { all, audit, get, holidaySet, insert, run, RuleError, transaction, type Db } from "./db-core";
import { workDatesBetween } from "./dates";
import { dateField, idField, optionalText, requiredText } from "./zod-helpers";

// ── Pure rules ──────────────────────────────────────────────────────────────

/** Scheduled work days in the range that are not holidays (spec 4.3). */
export function countLeaveDays(from: string, to: string, workDays: number[], holidays: Set<string>): number {
  return workDatesBetween(from, to, workDays, holidays).length;
}

/** The same count, split by calendar year. */
export function leaveDaysByYear(from: string, to: string, workDays: number[], holidays: Set<string>): Map<number, number> {
  const out = new Map<number, number>();
  for (const date of workDatesBetween(from, to, workDays, holidays)) {
    const year = Number(date.slice(0, 4));
    out.set(year, (out.get(year) ?? 0) + 1);
  }
  return out;
}

// ── Types and lookups ───────────────────────────────────────────────────────

export type LeaveType = { id: number; name: string; annual_credits: number | null; paid: number; active: number };
export type LeaveStatus = "pending" | "approved" | "denied" | "cancelled";
export type LeaveRequest = {
  id: number;
  employee_id: number;
  leave_type_id: number;
  date_from: string;
  date_to: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  decision_note: string | null;
  filed_at: string;
  decided_at: string | null;
};
export type LeaveRequestRow = LeaveRequest & {
  employee_no: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  type_name: string;
  paid: number;
};

export function listLeaveTypes(db: Db, activeOnly = false): Promise<LeaveType[]> {
  return all<LeaveType>(db, `SELECT * FROM leave_types ${activeOnly ? "WHERE active = 1" : ""} ORDER BY id`);
}

type EmployeeForLeave = { id: number; employee_no: string; date_hired: string; date_separated: string | null; work_days: string };

async function employeeForLeave(db: Db, id: number): Promise<EmployeeForLeave> {
  const employee = await get<EmployeeForLeave>(
    db,
    "SELECT e.id, e.employee_no, e.date_hired, e.date_separated, s.work_days FROM employees e JOIN schedules s ON s.id = e.schedule_id WHERE e.id = $1",
    id,
  );
  if (!employee) throw new RuleError("That employee no longer exists.");
  return employee;
}

async function requestById(db: Db, id: number): Promise<LeaveRequest> {
  const request = await get<LeaveRequest>(db, "SELECT * FROM leave_requests WHERE id = $1", id);
  if (!request) throw new RuleError("That leave request no longer exists.");
  return request;
}

// ── Balances: always calculated, never stored ───────────────────────────────

/** Credits for the year: HR's override when there is one, otherwise the type's default. Null means no limit. */
export async function creditsFor(db: Db, employeeId: number, leaveTypeId: number, year: number): Promise<{ credits: number | null; overridden: boolean }> {
  const override = await get<{ credits: number }>(db, "SELECT credits FROM leave_credits WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3", employeeId, leaveTypeId, year);
  if (override) return { credits: override.credits, overridden: true };
  const type = await get<{ annual_credits: number | null }>(db, "SELECT annual_credits FROM leave_types WHERE id = $1", leaveTypeId);
  return { credits: type?.annual_credits ?? null, overridden: false };
}

/** Days of approved requests that fall in the year. A request spanning New Year counts each day in its own year. */
export async function usedDays(db: Db, employeeId: number, leaveTypeId: number, year: number, exceptRequestId = 0): Promise<number> {
  const requests = await all<LeaveRequest>(
    db,
    `SELECT * FROM leave_requests WHERE employee_id = $1 AND leave_type_id = $2 AND status = 'approved' AND id <> $3
       AND date_from <= $4 AND date_to >= $5`,
    employeeId, leaveTypeId, exceptRequestId, `${year}-12-31`, `${year}-01-01`,
  );
  let used = 0;
  let schedule: { workDays: number[]; holidays: Set<string> } | null = null;
  for (const r of requests) {
    if (r.date_from.slice(0, 4) === r.date_to.slice(0, 4)) {
      used += r.days;
    } else {
      schedule ??= { workDays: parseWorkDays((await employeeForLeave(db, employeeId)).work_days), holidays: await holidaySet(db) };
      used += leaveDaysByYear(r.date_from, r.date_to, schedule.workDays, schedule.holidays).get(year) ?? 0;
    }
  }
  return used;
}

export type Balance = { credits: number | null; used: number; remaining: number | null };

export async function getBalance(db: Db, employeeId: number, leaveTypeId: number, year: number): Promise<Balance> {
  const { credits } = await creditsFor(db, employeeId, leaveTypeId, year);
  const used = await usedDays(db, employeeId, leaveTypeId, year);
  return { credits, used, remaining: credits === null ? null : credits - used };
}

export type TypeBalance = Balance & { type: LeaveType; overridden: boolean };

export async function balancesForEmployee(db: Db, employeeId: number, year: number, types?: LeaveType[]): Promise<TypeBalance[]> {
  const out: TypeBalance[] = [];
  for (const type of types ?? (await listLeaveTypes(db))) {
    out.push({
      type,
      overridden: (await creditsFor(db, employeeId, type.id, year)).overridden,
      ...(await getBalance(db, employeeId, type.id, year)),
    });
  }
  return out;
}

/**
 * The same numbers as `balancesForEmployee`, for every employee at once.
 * The balances page shows all employees by all types; asking one question per
 * cell is fine for a file on disk and far too slow for a database over a network.
 */
export async function balancesForAll(db: Db, year: number, types: LeaveType[]): Promise<Map<number, TypeBalance[]>> {
  const employees = await all<{ id: number; work_days: string }>(db, "SELECT e.id, s.work_days FROM employees e JOIN schedules s ON s.id = e.schedule_id ORDER BY e.id");
  const overrides = new Map<string, number>();
  for (const c of await all<{ employee_id: number; leave_type_id: number; credits: number }>(db, "SELECT employee_id, leave_type_id, credits FROM leave_credits WHERE year = $1", year)) {
    overrides.set(`${c.employee_id}|${c.leave_type_id}`, c.credits);
  }
  const requests = await all<LeaveRequest>(
    db,
    "SELECT * FROM leave_requests WHERE status = 'approved' AND date_from <= $1 AND date_to >= $2 ORDER BY id",
    `${year}-12-31`, `${year}-01-01`,
  );
  const workDays = new Map(employees.map((e) => [e.id, e.work_days]));
  let holidays: Set<string> | null = null;
  const used = new Map<string, number>();
  for (const r of requests) {
    let days = r.days;
    // A request spanning New Year counts each day in its own year, as in usedDays.
    if (r.date_from.slice(0, 4) !== r.date_to.slice(0, 4)) {
      holidays ??= await holidaySet(db);
      days = leaveDaysByYear(r.date_from, r.date_to, parseWorkDays(workDays.get(r.employee_id) ?? "[]"), holidays).get(year) ?? 0;
    }
    const key = `${r.employee_id}|${r.leave_type_id}`;
    used.set(key, (used.get(key) ?? 0) + days);
  }
  const out = new Map<number, TypeBalance[]>();
  for (const e of employees) {
    out.set(
      e.id,
      types.map((type) => {
        const override = overrides.get(`${e.id}|${type.id}`);
        const credits = override ?? type.annual_credits;
        const usedDays = used.get(`${e.id}|${type.id}`) ?? 0;
        return { type, overridden: override !== undefined, credits, used: usedDays, remaining: credits === null ? null : credits - usedDays };
      }),
    );
  }
  return out;
}

/** HR sets an employee's credits for a year by hand; null goes back to the type's default. */
export async function setCredits(db: Db, employeeId: number, leaveTypeId: number, year: number, credits: number | null): Promise<void> {
  await transaction(db, async (db) => {
    const employee = await employeeForLeave(db, employeeId);
    const type = await get<LeaveType>(db, "SELECT * FROM leave_types WHERE id = $1", leaveTypeId);
    if (!type) throw new RuleError("That leave type no longer exists.");
    if (credits === null) {
      await run(db, "DELETE FROM leave_credits WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3", employeeId, leaveTypeId, year);
    } else {
      if (type.annual_credits === null) throw new RuleError(`${type.name} has no limit, so there are no credits to edit.`);
      await run(
        db,
        "INSERT INTO leave_credits (employee_id, leave_type_id, year, credits) VALUES ($1, $2, $3, $4) ON CONFLICT (employee_id, leave_type_id, year) DO UPDATE SET credits = excluded.credits",
        employeeId, leaveTypeId, year, credits,
      );
    }
    await audit(db, "edit", "leave_credits", employeeId, `${type.name} credits of ${employee.employee_no} for ${year} ${credits === null ? "reset to the default" : `set to ${credits}`}`);
  });
}

// ── Filing ──────────────────────────────────────────────────────────────────

export const requestSchema = z.object({
  employee_id: idField("employee"),
  leave_type_id: idField("leave type"),
  date_from: dateField("First day"),
  date_to: dateField("Last day"),
  reason: requiredText("Reason", 300),
});
export type RequestInput = { employee_id: number; leave_type_id: number; date_from: string; date_to: string; reason: string };

export type RequestCheck = {
  days: number;
  /** Per year: days in this request and what would be left after approval (null = no limit). */
  byYear: { year: number; days: number; remaining: number | null; after: number | null }[];
  /** Why this request cannot be filed. Empty when it can. */
  problems: string[];
  /** Things HR should know that do not block filing. */
  notes: string[];
};

/** Works out the days and the balance for a request before it is saved. */
export async function checkRequest(db: Db, input: Omit<RequestInput, "reason">): Promise<RequestCheck> {
  const employee = await employeeForLeave(db, input.employee_id);
  const type = await get<LeaveType>(db, "SELECT * FROM leave_types WHERE id = $1", input.leave_type_id);
  const problems: string[] = [];
  const notes: string[] = [];
  if (!type) problems.push("That leave type no longer exists.");
  else if (!type.active) problems.push(`${type.name} is no longer in use.`);
  if (input.date_to < input.date_from) {
    problems.push("The last day is before the first day.");
    return { days: 0, byYear: [], problems, notes };
  }
  if (Number(input.date_to.slice(0, 4)) - Number(input.date_from.slice(0, 4)) > 1) {
    problems.push("A request cannot run for more than a year.");
    return { days: 0, byYear: [], problems, notes };
  }
  if (input.date_from < employee.date_hired) problems.push(`The request starts before the date hired (${employee.date_hired}).`);
  if (employee.date_separated && input.date_to > employee.date_separated) {
    problems.push(`The request runs past the separation date (${employee.date_separated}).`);
  }

  const split = leaveDaysByYear(input.date_from, input.date_to, parseWorkDays(employee.work_days), await holidaySet(db, input.date_from, input.date_to));
  const days = [...split.values()].reduce((a, b) => a + b, 0);
  if (days === 0) problems.push("This works out to 0 days: none of these dates is a scheduled work day that is not a holiday.");

  const overlap = await get<{ date_from: string; date_to: string; status: string }>(
    db,
    "SELECT date_from, date_to, status FROM leave_requests WHERE employee_id = $1 AND status IN ('pending', 'approved') AND date_from <= $2 AND date_to >= $3 ORDER BY id LIMIT 1",
    input.employee_id, input.date_to, input.date_from,
  );
  if (overlap) problems.push(`These dates overlap ${overlap.status === "approved" ? "an approved" : "a pending"} request (${overlap.date_from} to ${overlap.date_to}).`);

  const byYear: RequestCheck["byYear"] = [];
  for (const [year, n] of split) {
    const remaining = type ? (await getBalance(db, input.employee_id, type.id, year)).remaining : null;
    byYear.push({ year, days: n, remaining, after: remaining === null ? null : remaining - n });
  }
  for (const y of byYear) {
    if (y.after !== null && y.after < 0) {
      notes.push(`Only ${y.remaining} day${y.remaining === 1 ? "" : "s"} of ${type?.name} left for ${y.year}; this request cannot be approved as it stands.`);
    }
  }
  return { days, byYear, problems, notes };
}

export function fileRequest(db: Db, input: RequestInput): Promise<number> {
  return transaction(db, async (db) => {
    const check = await checkRequest(db, input);
    if (check.problems.length > 0) throw new RuleError(check.problems.join(" "));
    const employee = await employeeForLeave(db, input.employee_id);
    const id = await insert(
      db,
      "INSERT INTO leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, status, filed_at) VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7) RETURNING id",
      input.employee_id, input.leave_type_id, input.date_from, input.date_to, check.days, input.reason, new Date().toISOString(),
    );
    await audit(db, "create", "leave_request", id, `Filed ${check.days}-day leave for ${employee.employee_no}, ${input.date_from} to ${input.date_to}`);
    return id;
  });
}

// ── Decisions: pending → approved | denied, approved → cancelled ────────────

/** Dates in the request that already have attendance. Present wins over leave on those dates. */
export async function attendanceConflicts(db: Db, requestId: number): Promise<string[]> {
  const r = await requestById(db, requestId);
  return (await all<{ date: string }>(
    db,
    "SELECT date FROM attendance WHERE employee_id = $1 AND date BETWEEN $2 AND $3 AND time_in IS NOT NULL ORDER BY date",
    r.employee_id, r.date_from, r.date_to,
  )).map((a) => a.date);
}

/** `attendanceConflicts` for every open request in one query: request id → dates. */
export async function attendanceConflictsForOpen(db: Db): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  const rows = await all<{ id: number; date: string }>(
    db,
    `SELECT l.id, a.date FROM leave_requests l
     JOIN attendance a ON a.employee_id = l.employee_id AND a.date BETWEEN l.date_from AND l.date_to AND a.time_in IS NOT NULL
     WHERE l.status IN ('pending', 'approved') ORDER BY l.id, a.date`,
  );
  for (const r of rows) (out.get(r.id) ?? out.set(r.id, []).get(r.id)!).push(r.date);
  return out;
}

async function decide(db: Db, id: number, from: LeaveStatus, to: LeaveStatus, note: string | null, action: string): Promise<void> {
  const request = await requestById(db, id);
  if (request.status !== from) throw new RuleError(`Only ${from === "pending" ? "a pending" : "an approved"} request can be ${action}; this one is ${request.status}.`);
  await run(db, "UPDATE leave_requests SET status = $1, decision_note = $2, decided_at = $3 WHERE id = $4", to, note, new Date().toISOString(), id);
  const employee = await employeeForLeave(db, request.employee_id);
  await audit(db, to === "approved" ? "approve" : to === "denied" ? "deny" : "edit", "leave_request", id, `Leave of ${employee.employee_no}, ${request.date_from} to ${request.date_to}: ${to}`);
}

export async function approveRequest(db: Db, id: number): Promise<void> {
  await transaction(db, async (db) => {
    const request = await requestById(db, id);
    if (request.status !== "pending") throw new RuleError(`Only a pending request can be approved; this one is ${request.status}.`);
    const type = (await get<LeaveType>(db, "SELECT * FROM leave_types WHERE id = $1", request.leave_type_id))!;
    const employee = await employeeForLeave(db, request.employee_id);
    const split = leaveDaysByYear(request.date_from, request.date_to, parseWorkDays(employee.work_days), await holidaySet(db, request.date_from, request.date_to));
    // A single-year request is charged the days it was filed with.
    const needs = split.size <= 1 ? new Map([[Number(request.date_from.slice(0, 4)), request.days]]) : split;
    for (const [year, days] of needs) {
      const { remaining } = await getBalance(db, request.employee_id, type.id, year);
      if (remaining !== null && days > remaining) {
        throw new RuleError(
          `Not enough ${type.name} for ${year}: ${remaining} day${remaining === 1 ? "" : "s"} left, ${days} requested. Edit the credits, or file the extra days as leave without pay.`,
        );
      }
    }
    await decide(db, id, "pending", "approved", null, "approved");
  });
}

export function denyRequest(db: Db, id: number, note: string | null): Promise<void> {
  return transaction(db, (db) => decide(db, id, "pending", "denied", note, "denied"));
}

/** Cancelling approved leave returns the days, because balances are calculated. */
export function cancelRequest(db: Db, id: number, note: string | null = null): Promise<void> {
  return transaction(db, (db) => decide(db, id, "approved", "cancelled", note, "cancelled"));
}

export const decisionNote = optionalText("Note", 300);

// ── Lists ───────────────────────────────────────────────────────────────────

export function listRequests(db: Db, filter: { status?: LeaveStatus; employeeId?: number } = {}): Promise<LeaveRequestRow[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.status) {
    params.push(filter.status);
    where.push(`l.status = $${params.length}`);
  }
  if (filter.employeeId) {
    params.push(filter.employeeId);
    where.push(`l.employee_id = $${params.length}`);
  }
  return all<LeaveRequestRow>(
    db,
    `SELECT l.*, e.employee_no, e.first_name, e.middle_name, e.last_name, t.name AS type_name, t.paid
     FROM leave_requests l JOIN employees e ON e.id = l.employee_id JOIN leave_types t ON t.id = l.leave_type_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END, l.date_from DESC, l.id DESC`,
    ...params,
  );
}
