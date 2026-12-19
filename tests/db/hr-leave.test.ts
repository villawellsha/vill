import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { comingMonday, createHrCast, hrKit, manilaDay, plusDays, type HrCast } from "../helpers/hr";

/**
 * Build step 20: leave types, balances, requests and the ledger (rules 63 to
 * 65), with the row policies of each table. Every name, allowance and date
 * here is made up for the test.
 *
 * The figures, worked by hand:
 *   Vacation (test): paid, 10 days a year, carries over.
 *   Sick (test):     paid, 5 days a year, does not carry over.
 *   Unpaid (test):   unpaid, no allowance.
 *   The worker ends the year before with 4 vacation days and 3 sick days.
 *   Opening the year: vacation 4 carried + 10 = 14; sick 5 (the 3 are lost).
 *   The worker is scheduled Monday to Friday for four weeks from `monday`.
 */

let db: TestDb;
let cast: HrCast;
let kit: ReturnType<typeof hrKit>;
let boss: string;
let worker: string;
let other: string;
let vacation: string;
let sick: string;
let unpaid: string;
let monday: string;
let year: number;
let vacationLeave: string;

const call = <T = Record<string, unknown>>(actor: Actor, text: string, params: unknown[] = []) => kit.call<T>(actor, text, params);
const outsiders = (): Actor[] => [cast.tenant, cast.caretaker, cast.staff];
const balance = async (employee: string, type: string, ofYear = year) =>
  (await kit.one<{ balance_days: number }>("select balance_days from rentals.leave_balances where employee_id = $1 and leave_type_id = $2 and year = $3", [employee, type, ofYear]))?.balance_days ?? null;
const ask = async (actor: Actor, type: string, from: string, to: string) =>
  (await call<{ id: string }>(actor, "select rentals.request_leave($1, $2, $3, 'A reason made up for the test') as id", [type, from, to]))[0].id;
const day = (offset: number) => plusDays(monday, offset);

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  kit = hrKit(db, cast);
  ({ boss, worker, other } = await kit.team());
  monday = comingMonday();
  year = Number(monday.slice(0, 4));
  const [{ id: shift }] = await call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Day', '08:00', '17:00', 60) as id");
  // Monday to Friday for four weeks: 20 scheduled days.
  await call(cast.hr, "select rentals.set_schedule($1, $2, $3, $4, '{1,2,3,4,5}')", [worker, monday, day(25), shift]);
  await call(cast.hr, "select rentals.set_schedule($1, $2, $3, $4, '{1,2,3,4,5}')", [other, monday, day(4), shift]);
  // Two scheduled days in the past, for the attendance test.
  await call(cast.hr, "select rentals.set_schedule($1, $2, $3, $4)", [worker, manilaDay(-4), manilaDay(-3), shift]);
});
afterAll(() => db.close());

describe("rule 63: a leave type has a yearly allowance, is paid or not, and carries over or not", () => {
  it("HR keeps the types; nobody else does", async () => {
    [{ id: vacation }] = await call<{ id: string }>(cast.hr, "select rentals.save_leave_type(null, 'Vacation (test)', 10, true, true) as id");
    [{ id: sick }] = await call<{ id: string }>(cast.hr, "select rentals.save_leave_type(null, 'Sick (test)', 5, true, false) as id");
    [{ id: unpaid }] = await call<{ id: string }>(cast.admin, "select rentals.save_leave_type(null, 'Unpaid (test)', 0, false, false) as id");
    const row = await kit.one("select name, yearly_allowance_days, is_paid, carries_over, active from rentals.leave_types where id = $1", [vacation]);
    expect(row).toEqual({ name: "Vacation (test)", yearly_allowance_days: 10, is_paid: true, carries_over: true, active: true });
    for (const actor of [cast.payroll, cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select rentals.save_leave_type(null, 'Mine', 30, true, true)")).rejects.toThrow(/Only HR sets leave types/);
    }
    await expect(call("anon", "select rentals.save_leave_type(null, 'Mine', 30, true, true)")).rejects.toThrow(/permission denied/);
    await expect(call(cast.hr, "select rentals.save_leave_type(null, 'vacation (TEST)', 3, true, true)")).rejects.toThrow(/already a leave type with that name/);
    await expect(call(cast.hr, "select rentals.save_leave_type(null, 'Too many', 400, true, true)")).rejects.toThrow(/0 to 366/);
  });

  it("opening the year grants each allowance once and carries over only the types that carry over", async () => {
    await call(cast.hr, "select rentals.adjust_leave($1, $2, $3, 4, 'Left from the year before (test)')", [worker, vacation, year - 1]);
    await call(cast.hr, "select rentals.adjust_leave($1, $2, $3, 3, 'Left from the year before (test)')", [worker, sick, year - 1]);
    for (const actor of [cast.payroll, cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select rentals.open_leave_year($1)", [year])).rejects.toThrow(/Only HR opens a leave year/);
    }
    // Three active employees, two types with an allowance: 6 grants. One carry-over (the worker's 4 vacation days).
    const [{ n }] = await call<{ n: number }>(cast.hr, "select rentals.open_leave_year($1) as n", [year]);
    expect(n).toBe(7);
    expect(await balance(worker, vacation)).toBe(14);
    expect(await balance(worker, sick)).toBe(5);
    expect(await balance(other, vacation)).toBe(10);
    expect(await balance(worker, unpaid)).toBeNull();
    // Again: nothing new. After a hire: only the two grants of the new person.
    expect((await call<{ n: number }>(cast.hr, "select rentals.open_leave_year($1) as n", [year]))[0].n).toBe(0);
    await kit.employee({ name: "Test New Hire" });
    expect((await call<{ n: number }>(cast.hr, "select rentals.open_leave_year($1) as n", [year]))[0].n).toBe(2);
    expect(await balance(worker, vacation)).toBe(14);
    await expect(call(cast.hr, "select rentals.open_leave_year($1)", [year + 5])).rejects.toThrow(/last year, this year or next year/);
  });
});

describe("rule 64: a leave request names a type and dates and is decided by a supervisor or HR", () => {
  it("counts the scheduled days in the range, and a supervisor's approval takes them from the balance", async () => {
    // Monday to the next Monday: five weekdays, a weekend, one more Monday = 6 scheduled days.
    vacationLeave = await ask(cast.employee, vacation, monday, day(7));
    const filed = await kit.one<{ leave_dates: string[]; status: string }>("select leave_dates::text[] as leave_dates, status from rentals.leave_requests where id = $1", [vacationLeave]);
    expect(filed).toEqual({ status: "pending", leave_dates: [day(0), day(1), day(2), day(3), day(4), day(7)] });
    expect(await balance(worker, vacation)).toBe(14); // waiting takes nothing
    await call(cast.supervisor, "select rentals.decide_leave($1, true)", [vacationLeave]);
    expect(await balance(worker, vacation)).toBe(8); // 14 - 6
    const use = await kit.one("select kind, days, source, year from rentals.leave_ledger where leave_request_id = $1", [vacationLeave]);
    expect(use).toEqual({ kind: "use", days: -6, source: "request", year });
  });

  it("refuses dates that overlap an approved or waiting leave, a range with no work day, and a range across two years", async () => {
    await expect(ask(cast.employee, sick, day(7), day(8))).rejects.toThrow(/overlap a leave that is already waiting or approved/);
    await expect(ask(cast.employee, sick, day(12), day(13))).rejects.toThrow(/no scheduled work day/); // a Saturday and a Sunday
    await expect(ask(cast.employee, sick, `${year}-12-30`, `${year + 1}-01-02`)).rejects.toThrow(/one calendar year/);
    await expect(ask(cast.employee, sick, day(9), day(8))).rejects.toThrow(/first and the last day/);
    await expect(ask(cast.tenant, sick, day(8), day(9))).rejects.toThrow(/not linked to an employee record/);
    await expect(call("anon", "select rentals.request_leave($1, $2, $2)", [sick, day(8)])).rejects.toThrow(/permission denied/);
    await expect(call(cast.employee, "select rentals.request_leave($1, $2, $2, '', $3)", [sick, day(8), other])).rejects.toThrow(/for yourself only/);
  });

  it("refuses more days than the balance of a paid type, at the request and again at the approval", async () => {
    // Weeks three and four: 10 scheduled days, against 8 vacation days left.
    await expect(ask(cast.employee, vacation, day(14), day(25))).rejects.toThrow(/more days than the balance/);
    // Tuesday to Friday of week two: 4 sick days against 5.
    const sickLeave = await ask(cast.employee, sick, day(8), day(11));
    // HR takes 3 away while it waits: 2 left, 4 asked.
    await call(cast.hr, "select rentals.adjust_leave($1, $2, $3, -3, 'Entered twice by mistake (test)')", [worker, sick, year]);
    expect(await balance(worker, sick)).toBe(2);
    await expect(call(cast.hr, "select rentals.decide_leave($1, true)", [sickLeave])).rejects.toThrow(/no longer enough/);
    await call(cast.hr, "select rentals.adjust_leave($1, $2, $3, 3, 'Put back (test)')", [worker, sick, year]);
    await call(cast.hr, "select rentals.decide_leave($1, true)", [sickLeave]);
    expect(await balance(worker, sick)).toBe(1); // 5 - 3 + 3 - 4
    // An approved leave is cancelled by someone who could approve it, and the days come back.
    await expect(call(cast.employee, "select rentals.cancel_leave($1)", [sickLeave])).rejects.toThrow(/Ask your supervisor or HR/);
    await expect(call(cast.colleague, "select rentals.cancel_leave($1)", [sickLeave])).rejects.toThrow(/could not be found/);
    await call(cast.supervisor, "select rentals.cancel_leave($1, 'Plans changed')", [sickLeave]);
    expect(await balance(worker, sick)).toBe(5);
    expect((await kit.one<{ status: string }>("select status from rentals.leave_requests where id = $1", [sickLeave]))?.status).toBe("cancelled");
    await expect(call(cast.supervisor, "select rentals.cancel_leave($1)", [sickLeave])).rejects.toThrow(/already decided/);
  });

  it("an unpaid type is not held to a balance, and its use is still in the ledger", async () => {
    const leave = await ask(cast.employee, unpaid, day(14), day(25));
    await call(cast.hr, "select rentals.decide_leave($1, true)", [leave]);
    expect(await balance(worker, unpaid)).toBe(-10);
  });

  it("only the supervisor of that employee or HR decides, nobody their own, and a decision is final", async () => {
    const mine = await ask(cast.employee, sick, day(8), day(8));
    await expect(call(cast.employee, "select rentals.decide_leave($1, true)", [mine])).rejects.toThrow(/cannot decide your own request/);
    for (const actor of [cast.colleague, cast.payroll, ...outsiders()]) await expect(call(actor, "select rentals.decide_leave($1, true)", [mine])).rejects.toThrow(/could not be found/);
    await expect(call("anon", "select rentals.decide_leave($1, true)", [mine])).rejects.toThrow(/permission denied/);
    await expect(call(cast.supervisor, "select rentals.decide_leave($1, false)", [mine])).rejects.toThrow(/why it is declined/);
    await call(cast.supervisor, "select rentals.decide_leave($1, false, 'Too many people away')", [mine]);
    await expect(call(cast.hr, "select rentals.decide_leave($1, true)", [mine])).rejects.toThrow(/already decided/);
    expect(await balance(worker, sick)).toBe(5);
    // The supervisor does not decide for someone outside their team.
    const theirs = await ask(cast.colleague, sick, day(0), day(1));
    await expect(call(cast.supervisor, "select rentals.decide_leave($1, true)", [theirs])).rejects.toThrow(/could not be found/);
    // The employee withdraws a waiting request; nothing is written to the ledger.
    await call(cast.colleague, "select rentals.cancel_leave($1)", [theirs]);
    expect(await balance(other, sick)).toBe(5);
    expect((await db.sql.query("select 1 from rentals.leave_ledger where leave_request_id = $1", [theirs])).length).toBe(0);
    // HR files for an employee who cannot.
    const [{ id: forThem }] = await call<{ id: string }>(cast.hr, "select rentals.request_leave($1, $2, $3, 'Filed by HR (test)', $4) as id", [sick, day(2), day(3), other]);
    await call(cast.hr, "select rentals.decide_leave($1, true)", [forThem]);
    expect(await balance(other, sick)).toBe(3);
  });

  it("a request is never deleted or rewritten, on any connection", async () => {
    await expect(db.sql.query("delete from rentals.leave_requests where id = $1", [vacationLeave])).rejects.toThrow(/not deleted/);
    await expect(db.sql.query("update rentals.leave_requests set end_date = end_date + 1 where id = $1", [vacationLeave])).rejects.toThrow(/not rewritten/);
    await expect(db.sql.query("update rentals.leave_requests set status = 'pending', decided_at = null where id = $1", [vacationLeave])).rejects.toThrow(/already decided/);
  });

  it("a day of approved leave is on leave, not absent (rule 61)", async () => {
    const leaveDay = manilaDay(-3);
    const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_leave($1, $2, $2, 'Was unwell (test)') as id", [unpaid, leaveDay]);
    const before = await call<{ work_date: string; absent: boolean; on_leave: boolean; leave_paid: boolean | null }>(
      cast.employee, "select work_date::text, absent, on_leave, leave_paid from rentals.attendance_summary($1, $2, $3)", [worker, manilaDay(-4), leaveDay]);
    expect(before).toEqual([
      { work_date: manilaDay(-4), absent: true, on_leave: false, leave_paid: null },
      { work_date: leaveDay, absent: true, on_leave: false, leave_paid: null },
    ]);
    await call(cast.supervisor, "select rentals.decide_leave($1, true)", [id]);
    const after = await call(cast.employee, "select work_date::text, absent, on_leave, leave_paid from rentals.attendance_summary($1, $2, $3)", [worker, manilaDay(-4), leaveDay]);
    expect(after).toEqual([
      { work_date: manilaDay(-4), absent: true, on_leave: false, leave_paid: null },
      { work_date: leaveDay, absent: false, on_leave: true, leave_paid: false },
    ]);
  });
});

describe("rule 65: a balance changes only through the ledger", () => {
  it("every balance is the sum of its ledger rows", async () => {
    const rows = await db.sql.query<{ balance_days: number; ledger: number }>(
      `select b.balance_days, (select sum(l.days)::int from rentals.leave_ledger l
         where l.employee_id = b.employee_id and l.leave_type_id = b.leave_type_id and l.year = b.year) as ledger
       from rentals.leave_balances b`);
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) expect(row.balance_days).toBe(row.ledger);
    const kinds = await db.sql.query<{ kind: string }>("select distinct kind from rentals.leave_ledger order by kind");
    expect(kinds.map((row) => row.kind)).toEqual(["carry_over", "grant", "reversal", "use"]);
  });

  it("a balance cannot be written directly, and a ledger row cannot be changed or removed, even by the database owner", async () => {
    await expect(db.sql.query("update rentals.leave_balances set balance_days = 99")).rejects.toThrow(/only through the leave ledger/);
    await expect(db.sql.query("delete from rentals.leave_balances")).rejects.toThrow(/only through the leave ledger/);
    await expect(db.sql.query("insert into rentals.leave_balances (employee_id, leave_type_id, year, balance_days) values ($1, $2, 2030, 9)", [worker, vacation])).rejects.toThrow(/only through the leave ledger/);
    await expect(db.sql.query("update rentals.leave_ledger set days = 99")).rejects.toThrow();
    await expect(db.sql.query("delete from rentals.leave_ledger")).rejects.toThrow();
    expect(await balance(worker, vacation)).toBe(8);
  });

  it("only HR makes a manual entry, with a note", async () => {
    for (const actor of [cast.payroll, cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select rentals.adjust_leave($1, $2, $3, 5, 'For me')", [worker, vacation, year])).rejects.toThrow(/Only HR changes a leave balance/);
    }
    await expect(call("anon", "select rentals.adjust_leave($1, $2, $3, 5, 'For me')", [worker, vacation, year])).rejects.toThrow(/permission denied/);
    await expect(call(cast.hr, "select rentals.adjust_leave($1, $2, $3, 5, '')", [worker, vacation, year])).rejects.toThrow(/Say why/);
    await expect(call(cast.hr, "select rentals.adjust_leave($1, $2, $3, 0, 'Nothing')", [worker, vacation, year])).rejects.toThrow(/days to add/);
  });
});

describe("RLS, per table and per role", () => {
  const count = async (actor: Actor, table: string, employee?: string) =>
    (await call(actor, `select 1 from rentals.${table}${employee ? " where employee_id = $1" : ""}`, employee ? [employee] : [])).length;

  for (const table of ["leave_requests", "leave_ledger", "leave_balances"]) {
    it(`${table}: hr, payroll and the admin read everyone's; a supervisor their team's; an employee their own; a colleague, office staff, a caretaker and a tenant none`, async () => {
      for (const actor of [cast.hr, cast.payroll, cast.admin]) {
        expect(await count(actor, table, worker)).toBeGreaterThan(0);
        expect(await count(actor, table, other)).toBeGreaterThan(0);
      }
      expect(await count(cast.supervisor, table, worker)).toBeGreaterThan(0);
      expect(await count(cast.supervisor, table, other)).toBe(0);
      expect(await count(cast.employee, table, worker)).toBeGreaterThan(0);
      expect(await count(cast.employee, table, other)).toBe(0);
      expect(await count(cast.employee, table, boss)).toBe(0);
      expect(await count(cast.colleague, table, worker)).toBe(0);
      expect(await count(cast.colleague, table, other)).toBeGreaterThan(0);
      for (const actor of outsiders()) expect(await count(actor, table)).toBe(0);
      await expect(call("anon", `select 1 from rentals.${table}`)).rejects.toThrow(/permission denied/);
    });
  }

  it("leave_types: read by anyone with an employee record or an HR role, and by nobody else", async () => {
    for (const actor of [cast.hr, cast.payroll, cast.admin, cast.supervisor, cast.employee, cast.colleague]) expect(await count(actor, "leave_types")).toBe(3);
    for (const actor of outsiders()) expect(await count(actor, "leave_types")).toBe(0);
    await expect(call("anon", "select 1 from rentals.leave_types")).rejects.toThrow(/permission denied/);
  });

  for (const table of ["leave_types", "leave_requests", "leave_ledger", "leave_balances"]) {
    it(`${table}: no signed-in role writes the table directly`, async () => {
      for (const actor of [cast.admin, cast.hr, cast.payroll, cast.supervisor, cast.employee, cast.staff]) {
        await expect(call(actor, `update rentals.${table} set updated_at = now()`)).rejects.toThrow(/permission denied/);
        await expect(call(actor, `delete from rentals.${table}`)).rejects.toThrow(/permission denied/);
        await expect(call(actor, `insert into rentals.${table} default values`)).rejects.toThrow(/permission denied/);
      }
    });
  }
});
