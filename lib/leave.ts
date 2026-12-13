import { z } from "zod";
import { parseWorkDays } from "./attendance";
import { all, audit, get, holidaySet, run, RuleError, transaction, type Db } from "./db-core";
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

export function listLeaveTypes(db: Db, activeOnly = false): LeaveType[] {
  return all<LeaveType>(db, `SELECT * FROM leave_types ${activeOnly ? "WHERE active = 1" : ""} ORDER BY id`);
}

type EmployeeForLeave = { id: number; employee_no: string; date_hired: string; date_separated: string | null; work_days: string };

function employeeForLeave(db: Db, id: number): EmployeeForLeave {
  const employee = get<EmployeeForLeave>(
    db,
    "SELECT e.id, e.employee_no, e.date_hired, e.date_separated, s.work_days FROM employees e JOIN schedules s ON s.id = e.schedule_id WHERE e.id = ?",
    id,
  );
  if (!employee) throw new RuleError("That employee no longer exists.");
  return employee;
}

function requestById(db: Db, id: number): LeaveRequest {
  const request = get<LeaveRequest>(db, "SELECT * FROM leave_requests WHERE id = ?", id);
  if (!request) throw new RuleError("That leave request no longer exists.");
  return request;
}

// ── Balances: always calculated, never stored ───────────────────────────────

/** Credits for the year: HR's override when there is one, otherwise the type's default. Null means no limit. */
export function creditsFor(db: Db, employeeId: number, leaveTypeId: number, year: number): { credits: number | null; overridden: boolean } {
  const override = get<{ credits: number }>(db, "SELECT credits FROM leave_credits WHERE employee_id = ? AND leave_type_id = ? AND year = ?", employeeId, leaveTypeId, year);
  if (override) return { credits: override.credits, overridden: true };
  const type = get<{ annual_credits: number | null }>(db, "SELECT annual_credits FROM leave_types WHERE id = ?", leaveTypeId);
  return { credits: type?.annual_credits ?? null, overridden: false };
}

/** Days of approved requests that fall in the year. A request spanning New Year counts each day in its own year. */
export function usedDays(db: Db, employeeId: number, leaveTypeId: number, year: number, exceptRequestId = 0): number {
  const requests = all<LeaveRequest>(
    db,
    `SELECT * FROM leave_requests WHERE employee_id = ? AND leave_type_id = ? AND status = 'approved' AND id <> ?
       AND date_from <= ? AND date_to >= ?`,
    employeeId, leaveTypeId, exceptRequestId, `${year}-12-31`, `${year}-01-01`,
  );
  let used = 0;
  let schedule: { workDays: number[]; holidays: Set<string> } | null = null;
  for (const r of requests) {
    if (r.date_from.slice(0, 4) === r.date_to.slice(0, 4)) {
      used += r.days;
    } else {
      schedule ??= { workDays: parseWorkDays(employeeForLeave(db, employeeId).work_days), holidays: holidaySet(db) };
      used += leaveDaysByYear(r.date_from, r.date_to, schedule.workDays, schedule.holidays).get(year) ?? 0;
    }
  }
  return used;
}

export type Balance = { credits: number | null; used: number; remaining: number | null };

export function getBalance(db: Db, employeeId: number, leaveTypeId: number, year: number): Balance {
  const { credits } = creditsFor(db, employeeId, leaveTypeId, year);
  const used = usedDays(db, employeeId, leaveTypeId, year);
  return { credits, used, remaining: credits === null ? null : credits - used };
}

export type TypeBalance = Balance & { type: LeaveType; overridden: boolean };

export function balancesForEmployee(db: Db, employeeId: number, year: number, types = listLeaveTypes(db)): TypeBalance[] {
  return types.map((type) => ({
    type,
    overridden: creditsFor(db, employeeId, type.id, year).overridden,
    ...getBalance(db, employeeId, type.id, year),
  }));
}

/** HR sets an employee's credits for a year by hand; null goes back to the type's default. */
export function setCredits(db: Db, employeeId: number, leaveTypeId: number, year: number, credits: number | null): void {
  const employee = employeeForLeave(db, employeeId);
  const type = get<LeaveType>(db, "SELECT * FROM leave_types WHERE id = ?", leaveTypeId);
  if (!type) throw new RuleError("That leave type no longer exists.");
  if (credits === null) {
    run(db, "DELETE FROM leave_credits WHERE employee_id = ? AND leave_type_id = ? AND year = ?", employeeId, leaveTypeId, year);
  } else {
    if (type.annual_credits === null) throw new RuleError(`${type.name} has no limit, so there are no credits to edit.`);
    run(
      db,
      "INSERT INTO leave_credits (employee_id, leave_type_id, year, credits) VALUES (?, ?, ?, ?) ON CONFLICT(employee_id, leave_type_id, year) DO UPDATE SET credits = excluded.credits",
      employeeId, leaveTypeId, year, credits,
    );
  }
  audit(db, "edit", "leave_credits", employeeId, `${type.name} credits of ${employee.employee_no} for ${year} ${credits === null ? "reset to the default" : `set to ${credits}`}`);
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
export function checkRequest(db: Db, input: Omit<RequestInput, "reason">): RequestCheck {
  const employee = employeeForLeave(db, input.employee_id);
  const type = get<LeaveType>(db, "SELECT * FROM leave_types WHERE id = ?", input.leave_type_id);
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

  const split = leaveDaysByYear(input.date_from, input.date_to, parseWorkDays(employee.work_days), holidaySet(db, input.date_from, input.date_to));
  const days = [...split.values()].reduce((a, b) => a + b, 0);
  if (days === 0) problems.push("This works out to 0 days: none of these dates is a scheduled work day that is not a holiday.");

  const overlap = get<{ date_from: string; date_to: string; status: string }>(
    db,
    "SELECT date_from, date_to, status FROM leave_requests WHERE employee_id = ? AND status IN ('pending', 'approved') AND date_from <= ? AND date_to >= ?",
    input.employee_id, input.date_to, input.date_from,
  );
  if (overlap) problems.push(`These dates overlap ${overlap.status === "approved" ? "an approved" : "a pending"} request (${overlap.date_from} to ${overlap.date_to}).`);

  const byYear = [...split.entries()].map(([year, n]) => {
    const remaining = type ? getBalance(db, input.employee_id, type.id, year).remaining : null;
    return { year, days: n, remaining, after: remaining === null ? null : remaining - n };
  });
  for (const y of byYear) {
    if (y.after !== null && y.after < 0) {
      notes.push(`Only ${y.remaining} day${y.remaining === 1 ? "" : "s"} of ${type?.name} left for ${y.year}; this request cannot be approved as it stands.`);
    }
  }
  return { days, byYear, problems, notes };
}

export function fileRequest(db: Db, input: RequestInput): number {
  return transaction(db, () => {
    const check = checkRequest(db, input);
    if (check.problems.length > 0) throw new RuleError(check.problems.join(" "));
    const employee = employeeForLeave(db, input.employee_id);
    const { id } = run(
      db,
      "INSERT INTO leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, status, filed_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)",
      input.employee_id, input.leave_type_id, input.date_from, input.date_to, check.days, input.reason, new Date().toISOString(),
    );
    audit(db, "create", "leave_request", id, `Filed ${check.days}-day leave for ${employee.employee_no}, ${input.date_from} to ${input.date_to}`);
    return id;
  });
}

// ── Decisions: pending → approved | denied, approved → cancelled ────────────

/** Dates in the request that already have attendance. Present wins over leave on those dates. */
export function attendanceConflicts(db: Db, requestId: number): string[] {
  const r = requestById(db, requestId);
  return all<{ date: string }>(
    db,
    "SELECT date FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ? AND time_in IS NOT NULL ORDER BY date",
    r.employee_id, r.date_from, r.date_to,
  ).map((a) => a.date);
}

function decide(db: Db, id: number, from: LeaveStatus, to: LeaveStatus, note: string | null, action: string) {
  const request = requestById(db, id);
  if (request.status !== from) throw new RuleError(`Only ${from === "pending" ? "a pending" : "an approved"} request can be ${action}; this one is ${request.status}.`);
  run(db, "UPDATE leave_requests SET status = ?, decision_note = ?, decided_at = ? WHERE id = ?", to, note, new Date().toISOString(), id);
  const employee = employeeForLeave(db, request.employee_id);
  audit(db, to === "approved" ? "approve" : to === "denied" ? "deny" : "edit", "leave_request", id, `Leave of ${employee.employee_no}, ${request.date_from} to ${request.date_to}: ${to}`);
}

export function approveRequest(db: Db, id: number): void {
  transaction(db, () => {
    const request = requestById(db, id);
    if (request.status !== "pending") throw new RuleError(`Only a pending request can be approved; this one is ${request.status}.`);
    const type = get<LeaveType>(db, "SELECT * FROM leave_types WHERE id = ?", request.leave_type_id)!;
    const employee = employeeForLeave(db, request.employee_id);
    const split = leaveDaysByYear(request.date_from, request.date_to, parseWorkDays(employee.work_days), holidaySet(db, request.date_from, request.date_to));
    // A single-year request is charged the days it was filed with.
    const needs = split.size <= 1 ? new Map([[Number(request.date_from.slice(0, 4)), request.days]]) : split;
    for (const [year, days] of needs) {
      const { remaining } = getBalance(db, request.employee_id, type.id, year);
      if (remaining !== null && days > remaining) {
        throw new RuleError(
          `Not enough ${type.name} for ${year}: ${remaining} day${remaining === 1 ? "" : "s"} left, ${days} requested. Edit the credits, or file the extra days as leave without pay.`,
        );
      }
    }
    decide(db, id, "pending", "approved", null, "approved");
  });
}

export function denyRequest(db: Db, id: number, note: string | null): void {
  transaction(db, () => decide(db, id, "pending", "denied", note, "denied"));
}

/** Cancelling approved leave returns the days, because balances are calculated. */
export function cancelRequest(db: Db, id: number, note: string | null = null): void {
  transaction(db, () => decide(db, id, "approved", "cancelled", note, "cancelled"));
}

export const decisionNote = optionalText("Note", 300);

// ── Lists ───────────────────────────────────────────────────────────────────

export function listRequests(db: Db, filter: { status?: LeaveStatus; employeeId?: number } = {}): LeaveRequestRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.status) {
    where.push("l.status = ?");
    params.push(filter.status);
  }
  if (filter.employeeId) {
    where.push("l.employee_id = ?");
    params.push(filter.employeeId);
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
