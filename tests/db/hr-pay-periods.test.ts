import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { createHrCast, hrKit, manilaDay, type HrCast } from "../helpers/hr";

/**
 * Build step 21: pay periods, locking and the payroll-ready export (rules 66
 * to 69), with the row policies of each table. Every name, date, time and
 * rate here is made up for the test.
 *
 * Two periods, both in the past: A is days -34 to -21, B is days -20 to -7.
 * The worker's days in B, on a shift of 08:00 to 17:00 with a 60 minute break
 * (480 scheduled minutes), worked by hand:
 *
 *   day  scheduled  what happened                       comes to
 *   -20  yes        in 08:00, out 17:00                 regular 480
 *   -19  yes        in 08:17, out 17:45, 30 min OT ok   late 17, regular 463, overtime 30 (ordinary)
 *   -18  yes        in 08:00, out 16:00                 undertime 60, regular 420
 *   -17  yes        nothing                             absent
 *   -16  yes        approved unpaid leave               unpaid leave 1, not absent
 *   -15  no         in 09:00, out 12:00, 180 min OT ok  overtime 180 (rest day)
 *   -14  yes        a regular holiday; in 08:00, out 17:00   regular 480, regular-holiday minutes 480
 *   -13  yes        approved paid leave                 paid leave 1, not absent
 *
 *   days worked 5 · regular 480 + 463 + 420 + 480 = 1843 · late 17 · undertime 60 · absences 1
 */

let db: TestDb;
let cast: HrCast;
let kit: ReturnType<typeof hrKit>;
let boss: string;
let worker: string;
let other: string;
let shift: string;
let periodA: string;
let periodB: string;
const A = { start: manilaDay(-34), end: manilaDay(-21) };
const B = { start: manilaDay(-20), end: manilaDay(-7) };
const RATE = 2_345_678; // centavos; an odd figure, so it is easy to search for

const call = <T = Record<string, unknown>>(actor: Actor, text: string, params: unknown[] = []) => kit.call<T>(actor, text, params);
const outsiders = (): Actor[] => [cast.tenant, cast.caretaker, cast.staff];
const schedule = (employee: string, date: string) => call(cast.hr, "select rentals.set_schedule($1, $2, $2, $3)", [employee, date, shift]);
async function worked(date: string, timeIn: string, timeOut: string) {
  const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_correction($1, $2, $3, 'Forgot to clock, made up for the test') as id", [date, timeIn, timeOut]);
  await call(cast.hr, "select rentals.decide_correction($1, true)", [id]);
}
async function overtime(date: string, minutes: number) {
  const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_overtime($1, $2, 'Made up for the test') as id", [date, minutes]);
  await call(cast.supervisor, "select rentals.decide_overtime($1, true)", [id]);
}
const period = (start: string, end: string, actor: Actor = cast.payroll) => call<{ id: string }>(actor, "select rentals.save_pay_period($1, $2) as id", [start, end]);
const audits = async (action: string, id: string) => db.sql.query<{ actor_id: string; after: unknown }>("select actor_id, after from rentals.audit_log where action = $1 and record_id = $2", [action, id]);

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  kit = hrKit(db, cast);
  ({ boss, worker, other } = await kit.team());
  [{ id: shift }] = await call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Day', '08:00', '17:00', 60) as id");
  for (const offset of [-20, -19, -18, -17, -16, -14, -13]) await schedule(worker, manilaDay(offset));
  await worked(manilaDay(-20), "08:00", "17:00");
  await worked(manilaDay(-19), "08:17", "17:45");
  await overtime(manilaDay(-19), 30);
  await worked(manilaDay(-18), "08:00", "16:00");
  await worked(manilaDay(-15), "09:00", "12:00");
  await overtime(manilaDay(-15), 180);
  await call(cast.hr, "select rentals.save_holiday($1, 'Founding day (test)', 'regular')", [manilaDay(-14)]);
  await worked(manilaDay(-14), "08:00", "17:00");
  const [{ id: unpaid }] = await call<{ id: string }>(cast.hr, "select rentals.save_leave_type(null, 'Unpaid (test)', 0, false, false) as id");
  const [{ id: paid }] = await call<{ id: string }>(cast.hr, "select rentals.save_leave_type(null, 'Paid (test)', 5, true, false) as id");
  await call(cast.hr, "select rentals.adjust_leave($1, $2, $3, 5, 'Granted for the test')", [worker, paid, Number(manilaDay(-13).slice(0, 4))]);
  for (const [type, offset] of [[unpaid, -16], [paid, -13]] as const) {
    const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_leave($1, $2, $2, 'Made up for the test') as id", [type, manilaDay(offset)]);
    await call(cast.supervisor, "select rentals.decide_leave($1, true)", [id]);
  }
  // Rule 56: the row in force is the latest one that starts on or before the last day of the period.
  await call(cast.payroll, "select rentals.add_compensation($1, $2, 'monthly', 1500000, 'Starting pay (test)')", [worker, manilaDay(-200)]);
  await call(cast.payroll, "select rentals.add_compensation($1, $2, 'monthly', $3, 'Raise (test)')", [worker, B.end, RATE]);
  await call(cast.payroll, "select rentals.add_compensation($1, $2, 'monthly', 9900000, 'Later raise (test)')", [worker, manilaDay(-6)]);
});
afterAll(() => db.close());

describe("rule 66: a pay period has a start, an end and a status, and periods do not overlap", () => {
  it("HR or payroll makes a period; it starts open; nobody else makes one", async () => {
    [{ id: periodA }] = await period(A.start, A.end, cast.hr);
    [{ id: periodB }] = await period(B.start, B.end);
    expect(await kit.one("select start_date::text, end_date::text, status, locked_at from rentals.pay_periods where id = $1", [periodA])).toEqual({ start_date: A.start, end_date: A.end, status: "open", locked_at: null });
    for (const actor of [cast.supervisor, cast.employee, ...outsiders()]) await expect(period(manilaDay(30), manilaDay(40), actor)).rejects.toThrow(/Only HR or payroll makes a pay period/);
    await expect(period(manilaDay(30), manilaDay(40), "anon")).rejects.toThrow(/permission denied/);
    await expect(period(manilaDay(40), manilaDay(30))).rejects.toThrow(/first and the last day/);
    await expect(period(manilaDay(30), manilaDay(130))).rejects.toThrow(/at most 62 days/);
  });

  it("refuses a period that overlaps another, by one day or wholly, on every connection", async () => {
    await expect(period(B.end, manilaDay(0))).rejects.toThrow(/overlap another pay period/);
    await expect(period(manilaDay(-40), A.start)).rejects.toThrow(/overlap another pay period/);
    await expect(period(manilaDay(-30), manilaDay(-25))).rejects.toThrow(/overlap another pay period/);
    await expect(db.sql.query("insert into rentals.pay_periods (start_date, end_date) values ($1, $2)", [manilaDay(-22), manilaDay(-10)])).rejects.toThrow(/overlap another pay period/);
    await expect(db.sql.query("update rentals.pay_periods set end_date = end_date + 5 where id = $1", [periodA])).rejects.toThrow(/dates of a pay period do not change/);
    await expect(db.sql.query("insert into rentals.pay_periods (start_date, end_date, status) values ($1, $2, 'review')", [manilaDay(50), manilaDay(60)])).rejects.toThrow(/starts open/);
  });

  it("moves between open and review; an open one can be removed", async () => {
    const [{ id }] = await period(manilaDay(100), manilaDay(113));
    await expect(call(cast.employee, "select rentals.set_pay_period_status($1, 'review')", [id])).rejects.toThrow(/Only HR or payroll/);
    await call(cast.hr, "select rentals.set_pay_period_status($1, 'review')", [id]);
    await expect(call(cast.hr, "select rentals.delete_pay_period($1)", [id])).rejects.toThrow(/Only an open pay period/);
    await expect(call(cast.hr, "select rentals.set_pay_period_status($1, 'locked')", [id])).rejects.toThrow(/open or review/);
    await call(cast.payroll, "select rentals.set_pay_period_status($1, 'open')", [id]);
    await expect(call(cast.supervisor, "select rentals.delete_pay_period($1)", [id])).rejects.toThrow(/Only HR or payroll/);
    await call(cast.payroll, "select rentals.delete_pay_period($1)", [id]);
    expect(await kit.one("select 1 as found from rentals.pay_periods where id = $1", [id])).toBeUndefined();
  });
});

describe("rules 67 and 68: locking", () => {
  it("is for payroll or the admin, from review, after the last day, with nothing still waiting", async () => {
    await expect(call(cast.payroll, "select rentals.lock_pay_period($1)", [periodA])).rejects.toThrow(/Send the pay period to review first/);
    await call(cast.hr, "select rentals.set_pay_period_status($1, 'review')", [periodA]);
    for (const actor of [cast.hr, cast.supervisor, cast.employee, ...outsiders()]) await expect(call(actor, "select rentals.lock_pay_period($1)", [periodA])).rejects.toThrow(/Only payroll or the admin locks/);
    await expect(call("anon", "select rentals.lock_pay_period($1)", [periodA])).rejects.toThrow(/permission denied/);
    // The status cannot be set to locked around the function, even by the database owner.
    await expect(db.sql.query("update rentals.pay_periods set status = 'locked', locked_at = now() where id = $1", [periodA])).rejects.toThrow(/locked with the lock button/);

    // A request still waiting inside the period blocks the lock.
    const [{ id: waiting }] = await call<{ id: string }>(cast.colleague, "select rentals.request_overtime($1, 60, 'Made up for the test') as id", [manilaDay(-25)]);
    expect((await call<{ b: Record<string, unknown> }>(cast.hr, "select rentals.pay_period_blockers($1) as b", [periodA]))[0].b).toEqual({ not_over: false, corrections: 0, overtime: 1, leave: 0, clocked_in: 0 });
    await expect(call(cast.payroll, "select rentals.lock_pay_period($1)", [periodA])).rejects.toThrow(/still waiting/);
    await call(cast.hr, "select rentals.decide_overtime($1, false, 'Not agreed beforehand')", [waiting]);

    // Three employees, nothing recorded in A: three rows of zeros.
    expect((await call<{ n: number }>(cast.payroll, "select rentals.lock_pay_period($1) as n", [periodA]))[0].n).toBe(3);
    expect(await kit.one("select status, locked_by, locked_at is not null as stamped from rentals.pay_periods where id = $1", [periodA])).toEqual({ status: "locked", locked_by: cast.payroll.id, stamped: true });
    await expect(call(cast.payroll, "select rentals.lock_pay_period($1)", [periodA])).rejects.toThrow(/already locked/);

    // A period that has not ended is not locked.
    const [{ id: current }] = await period(manilaDay(-6), manilaDay(7));
    await call(cast.payroll, "select rentals.set_pay_period_status($1, 'review')", [current]);
    await expect(call(cast.admin, "select rentals.lock_pay_period($1)", [current])).rejects.toThrow(/after its last day/);
    await call(cast.payroll, "select rentals.set_pay_period_status($1, 'open')", [current]);
    await call(cast.payroll, "select rentals.delete_pay_period($1)", [current]);
  });

  it("rule 67: nothing inside a locked period changes: attendance, corrections, overtime, leave, schedules, holidays", async () => {
    const inside = manilaDay(-25);
    const refused = /locked pay period/;
    await expect(call(cast.employee, "select rentals.request_correction($1, '08:00', '17:00', 'Forgot to clock in')", [inside])).rejects.toThrow(refused);
    await expect(call(cast.employee, "select rentals.request_overtime($1, 60, 'Stayed late')", [inside])).rejects.toThrow(refused);
    await expect(schedule(worker, inside)).rejects.toThrow(refused);
    await expect(call(cast.hr, "select rentals.save_holiday($1, 'Late holiday (test)', 'special')", [inside])).rejects.toThrow(refused);
    await expect(db.sql.query("insert into rentals.attendance (employee_id, work_date, clock_in, effective_in) values ($1, $2, now(), now())", [worker, inside])).rejects.toThrow(refused);
    await expect(db.sql.query("insert into rentals.leave_requests (employee_id, leave_type_id, start_date, end_date, leave_dates) select $1, id, $2, $2, array[$2::date] from rentals.leave_types limit 1", [worker, inside])).rejects.toThrow(refused);
    // A leave that only touches the locked period is refused too.
    await expect(db.sql.query("insert into rentals.leave_requests (employee_id, leave_type_id, start_date, end_date, leave_dates) select $1, id, $2, $3, array[$3::date] from rentals.leave_types limit 1", [worker, A.end, B.start])).rejects.toThrow(refused);
    // The overtime request declined before the lock is frozen as it stands.
    await expect(db.sql.query("update rentals.overtime_requests set reason = 'Changed afterwards' where work_date = $1", [inside])).rejects.toThrow(refused);
    await expect(db.sql.query("update rentals.pay_periods set status = 'open', locked_at = null where id = $1", [periodA])).rejects.toThrow(/is locked/);
    await expect(db.sql.query("delete from rentals.pay_periods where id = $1", [periodA])).rejects.toThrow(/Only an open pay period/);
    await expect(call(cast.payroll, "select rentals.set_pay_period_status($1, 'open')", [periodA])).rejects.toThrow(/is locked/);
    // The open period next to it is untouched.
    await schedule(other, manilaDay(-12));
    await call(cast.hr, "select rentals.clear_schedule($1, $2, $2)", [other, manilaDay(-12)]);
  });

  it("rule 67: a correction after locking is an adjustment in the next open period", async () => {
    const inside = manilaDay(-25);
    for (const actor of [cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select rentals.add_payroll_adjustment($1, $2, 'late_minutes', -10, 'Was on time')", [worker, inside])).rejects.toThrow(/Only HR or payroll enters an adjustment/);
    }
    await expect(call(cast.hr, "select rentals.add_payroll_adjustment($1, $2, 'late_minutes', -10, 'Was on time')", [worker, manilaDay(-10)])).rejects.toThrow(/not in a locked pay period/);
    await expect(call(cast.hr, "select rentals.add_payroll_adjustment($1, $2, 'gross_pay', 500, 'Pay is not kept here')", [worker, inside])).rejects.toThrow(/which figure/);
    await expect(call(cast.hr, "select rentals.add_payroll_adjustment($1, $2, 'late_minutes', -10, '')", [worker, inside])).rejects.toThrow(/Say why/);
    const [{ id }] = await call<{ id: string }>(cast.hr, "select rentals.add_payroll_adjustment($1, $2, 'late_minutes', -10, 'The gate log shows 08:00 (test)') as id", [worker, inside]);
    expect(await kit.one("select pay_period_id, item, amount from rentals.payroll_adjustments where id = $1", [id])).toEqual({ pay_period_id: periodB, item: "late_minutes", amount: -10 });
    const [{ id: mistaken }] = await call<{ id: string }>(cast.payroll, "select rentals.add_payroll_adjustment($1, $2, 'absences', 1, 'Entered by mistake (test)') as id", [other, inside]);
    await expect(db.sql.query("update rentals.payroll_adjustments set amount = 5 where id = $1", [mistaken])).rejects.toThrow(/not rewritten/);
    await call(cast.payroll, "select rentals.remove_payroll_adjustment($1)", [mistaken]);
    await expect(call(cast.hr, "select rentals.delete_pay_period($1)", [periodB])).rejects.toThrow(/holds adjustments/);
  });

  it("rule 68: the review shows the figures without pay, to HR and payroll only", async () => {
    const rows = await call<{ employee_id: string; regular_minutes: number }>(cast.hr, "select * from rentals.pay_period_preview($1)", [periodB]);
    expect(rows.map((row) => row.employee_id).sort()).toEqual([boss, worker, other].sort());
    expect(Object.keys(rows[0])).not.toContain("rate_centavos");
    expect(rows.find((row) => row.employee_id === worker)?.regular_minutes).toBe(1843);
    for (const actor of [cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select * from rentals.pay_period_preview($1)", [periodB])).rejects.toThrow(/Only HR or payroll reviews/);
      await expect(call(actor, "select rentals.pay_period_blockers($1)", [periodB])).rejects.toThrow(/Only HR or payroll reviews/);
    }
    await expect(call("anon", "select * from rentals.pay_period_preview($1)", [periodB])).rejects.toThrow(/permission denied/);
  });

  it("rule 68: locking makes one row per employee, with the figures worked out by hand above and the pay row in force", async () => {
    await call(cast.payroll, "select rentals.set_pay_period_status($1, 'review')", [periodB]);
    expect((await call<{ n: number }>(cast.admin, "select rentals.lock_pay_period($1) as n", [periodB]))[0].n).toBe(3);
    const row = await kit.one(
      `select employee_no, full_name, days_worked, regular_minutes, late_minutes, undertime_minutes, absences,
              overtime_ordinary_minutes, overtime_rest_day_minutes, overtime_regular_holiday_minutes, overtime_special_holiday_minutes,
              paid_leave_days, unpaid_leave_days, regular_holiday_minutes, special_holiday_minutes,
              pay_type, rate_centavos::int as rate_centavos, compensation_effective_date::text, adjustments
       from rentals.payroll_inputs where pay_period_id = $1 and employee_id = $2`, [periodB, worker]);
    expect(row).toEqual({
      employee_no: "T-2", full_name: "Test Worker",
      days_worked: 5, regular_minutes: 1843, late_minutes: 17, undertime_minutes: 60, absences: 1,
      overtime_ordinary_minutes: 30, overtime_rest_day_minutes: 180, overtime_regular_holiday_minutes: 0, overtime_special_holiday_minutes: 0,
      paid_leave_days: 1, unpaid_leave_days: 1, regular_holiday_minutes: 480, special_holiday_minutes: 0,
      // The raise that starts on the last day of the period, not the one that starts after it.
      pay_type: "monthly", rate_centavos: RATE, compensation_effective_date: B.end,
      adjustments: [{ for_date: manilaDay(-25), item: "late_minutes", amount: -10, note: "The gate log shows 08:00 (test)" }],
    });
    // Someone with no pay row and nothing recorded: zeros and no rate.
    expect(await kit.one("select days_worked, regular_minutes, absences, pay_type, rate_centavos, adjustments from rentals.payroll_inputs where pay_period_id = $1 and employee_id = $2", [periodB, boss]))
      .toEqual({ days_worked: 0, regular_minutes: 0, absences: 0, pay_type: null, rate_centavos: null, adjustments: [] });
    // No column holds a computed pay.
    const columns = (await db.sql.query<{ column_name: string }>("select column_name from information_schema.columns where table_schema = 'rentals' and table_name = 'payroll_inputs'")).map((c) => c.column_name);
    expect(columns.filter((name) => /gross|net|tax|sss|philhealth|pagibig|contribution|deduction|amount|total/.test(name))).toEqual([]);
  });

  it("payroll inputs and a locked period's adjustments never change, on any connection", async () => {
    await expect(db.sql.query("update rentals.payroll_inputs set regular_minutes = 0")).rejects.toThrow(/never change/);
    await expect(db.sql.query("delete from rentals.payroll_inputs")).rejects.toThrow(/never change/);
    await expect(db.sql.query("insert into rentals.payroll_inputs (pay_period_id, employee_id, full_name, days_worked, regular_minutes, late_minutes, undertime_minutes, absences, overtime_ordinary_minutes, overtime_rest_day_minutes, overtime_regular_holiday_minutes, overtime_special_holiday_minutes, paid_leave_days, unpaid_leave_days, regular_holiday_minutes, special_holiday_minutes) values ($1, $2, 'X', 0,0,0,0,0,0,0,0,0,0,0,0,0)", [periodB, worker])).rejects.toThrow(/never change/);
    await expect(db.sql.query("delete from rentals.payroll_adjustments where pay_period_id = $1", [periodB])).rejects.toThrow(/locked pay period/);
    // The worker's days in B are frozen now.
    await expect(call(cast.employee, "select rentals.request_correction($1, '08:00', '17:00', 'I was there (test)')", [manilaDay(-17)])).rejects.toThrow(/locked pay period/);
    // With no open period after it, an adjustment has nowhere to go until one is made.
    await expect(call(cast.hr, "select rentals.add_payroll_adjustment($1, $2, 'absences', -1, 'Was present (test)')", [worker, manilaDay(-17)])).rejects.toThrow(/Make the next pay period first/);
    const [{ id: next }] = await period(manilaDay(-6), manilaDay(7));
    const [{ id }] = await call<{ id: string }>(cast.hr, "select rentals.add_payroll_adjustment($1, $2, 'absences', -1, 'Was present (test)') as id", [worker, manilaDay(-17)]);
    expect((await kit.one<{ pay_period_id: string }>("select pay_period_id from rentals.payroll_adjustments where id = $1", [id]))?.pay_period_id).toBe(next);
  });
});

describe("rules 68 and 69: the export and the audit log", () => {
  it("payroll and the admin download the export of a locked period; everyone else is refused", async () => {
    const rows = await call<Record<string, unknown>>(cast.payroll, "select * from rentals.payroll_export($1)", [periodB]);
    expect(rows).toHaveLength(3);
    const mine = rows.find((row) => row.full_name === "Test Worker");
    expect(mine).toMatchObject({ employee_no: "T-2", days_worked: 5, regular_minutes: 1843, late_minutes: 17, undertime_minutes: 60, absences: 1, overtime_ordinary_minutes: 30, overtime_rest_day_minutes: 180, paid_leave_days: 1, unpaid_leave_days: 1, regular_holiday_minutes: 480, pay_type: "monthly" });
    expect(Number(mine?.rate_centavos)).toBe(RATE);
    // Private details (rule 55) are not in the export.
    expect(Object.keys(rows[0]).filter((key) => /sss|philhealth|pagibig|tin|bank|address|birth|mobile|email/.test(key))).toEqual([]);
    for (const actor of [cast.hr, cast.supervisor, cast.employee, cast.colleague, ...outsiders()]) {
      await expect(call(actor, "select * from rentals.payroll_export($1)", [periodB])).rejects.toThrow(/Only payroll or the admin downloads/);
    }
    await expect(call("anon", "select * from rentals.payroll_export($1)", [periodB])).rejects.toThrow(/permission denied/);
    const [{ id: open }] = await db.sql.query<{ id: string }>("select id from rentals.pay_periods where status = 'open'");
    await expect(call(cast.payroll, "select * from rentals.payroll_export($1)", [open])).rejects.toThrow(/once the pay period is locked/);
  });

  it("rule 69: each lock and each download is one audit row that names the period and holds no figure", async () => {
    const locks = await audits("pay_period.locked", periodB);
    expect(locks).toEqual([{ actor_id: cast.admin.id, after: { start_date: B.start, end_date: B.end, employees: 3 } }]);
    expect(await audits("pay_period.locked", periodA)).toHaveLength(1);
    const before = (await audits("pay_period.exported", periodB)).length;
    expect(before).toBe(1); // the one download by payroll above; the refused ones wrote nothing
    await call(cast.admin, "select * from rentals.payroll_export($1)", [periodB]);
    const downloads = await audits("pay_period.exported", periodB);
    expect(downloads.map((row) => row.actor_id)).toEqual([cast.payroll.id, cast.admin.id]);
    const text = JSON.stringify(await db.sql.query("select before, after, note from rentals.audit_log where action like 'pay_period.%'"));
    expect(text).not.toContain(String(RATE));
    expect(text).not.toContain("1843");
    expect(text).not.toContain("Test Worker");
  });
});

describe("RLS, per table and per role", () => {
  const count = async (actor: Actor, table: string, where = "") => (await call(actor, `select 1 from rentals.${table} ${where}`)).length;

  it("payroll_inputs: payroll and the admin only; not HR, not a supervisor, not the employee the row is about", async () => {
    for (const actor of [cast.payroll, cast.admin]) expect(await count(actor, "payroll_inputs")).toBe(6);
    for (const actor of [cast.hr, cast.supervisor, cast.employee, cast.colleague, ...outsiders()]) expect(await count(actor, "payroll_inputs")).toBe(0);
    await expect(call("anon", "select 1 from rentals.payroll_inputs")).rejects.toThrow(/permission denied/);
  });

  it("payroll_adjustments: hr, payroll and the admin; nobody else", async () => {
    for (const actor of [cast.hr, cast.payroll, cast.admin]) expect(await count(actor, "payroll_adjustments")).toBe(2);
    for (const actor of [cast.supervisor, cast.employee, cast.colleague, ...outsiders()]) expect(await count(actor, "payroll_adjustments")).toBe(0);
    await expect(call("anon", "select 1 from rentals.payroll_adjustments")).rejects.toThrow(/permission denied/);
  });

  it("pay_periods: anyone with an HR role or an employee record; nobody else", async () => {
    for (const actor of [cast.hr, cast.payroll, cast.admin, cast.supervisor, cast.employee, cast.colleague]) expect(await count(actor, "pay_periods")).toBe(3);
    for (const actor of outsiders()) expect(await count(actor, "pay_periods")).toBe(0);
    await expect(call("anon", "select 1 from rentals.pay_periods")).rejects.toThrow(/permission denied/);
  });

  for (const table of ["pay_periods", "payroll_adjustments", "payroll_inputs"]) {
    it(`${table}: no signed-in role writes the table directly`, async () => {
      for (const actor of [cast.admin, cast.hr, cast.payroll, cast.supervisor, cast.employee, cast.staff]) {
        await expect(call(actor, `update rentals.${table} set updated_at = now()`)).rejects.toThrow(/permission denied/);
        await expect(call(actor, `delete from rentals.${table}`)).rejects.toThrow(/permission denied/);
        await expect(call(actor, `insert into rentals.${table} default values`)).rejects.toThrow(/permission denied/);
      }
    });
  }

  it("the helper functions of the lock cannot be called by a signed-in role", async () => {
    for (const actor of [cast.admin, cast.payroll, cast.employee]) {
      await expect(call(actor, "select * from rentals.period_figures($1, $2)", [B.start, B.end])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "select * from rentals.attendance_days($1, $2, $3)", [worker, B.start, B.end])).rejects.toThrow(/permission denied/);
    }
  });
});
