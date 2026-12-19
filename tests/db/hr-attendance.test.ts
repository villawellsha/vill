import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { createHrCast, hrKit, manilaDay, manilaInstant, type HrCast } from "../helpers/hr";

/**
 * Build step 19: shifts, schedules, holidays, attendance, corrections and
 * overtime (rules 57 to 62, 69), with the row policies of each table.
 * Every name, date and time here is made up for the test.
 */

let db: TestDb;
let cast: HrCast;
let kit: ReturnType<typeof hrKit>;
let boss: string;
let worker: string;
let other: string;
let dayShift: string;
let nightShift: string;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  kit = hrKit(db, cast);
  ({ boss, worker, other } = await kit.team());
  // 08:00 to 17:00 with a 60 minute break: 480 scheduled minutes.
  [{ id: dayShift }] = await kit.call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Day', '08:00', '17:00', 60) as id");
  // 22:00 to 06:00 the next day with a 60 minute break: 420 scheduled minutes.
  [{ id: nightShift }] = await kit.call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Night', '22:00', '06:00', 60) as id");
});
afterAll(() => db.close());

const call = <T = Record<string, unknown>>(actor: Actor, text: string, params: unknown[] = []) => kit.call<T>(actor, text, params);
const one = <T = Record<string, unknown>>(text: string, params: unknown[] = []) => kit.one<T>(text, params);
const outsiders = (): Actor[] => [cast.tenant, cast.caretaker, cast.staff];

type Day = {
  work_date: string; scheduled: boolean; scheduled_minutes: number; complete: boolean; regular_minutes: number; late_minutes: number;
  undertime_minutes: number; absent: boolean; extra_minutes: number; approved_overtime_minutes: number; overtime_minutes: number; overtime_kind: string; holiday_kind: string | null;
};
const summary = async (actor: Actor, employee: string, date: string) =>
  (await call<Day>(actor, "select work_date::text, scheduled, scheduled_minutes, complete, regular_minutes, late_minutes, undertime_minutes, absent, extra_minutes, approved_overtime_minutes, overtime_minutes, overtime_kind, holiday_kind from rentals.attendance_summary($1, $2, $2)", [employee, date]))[0];

/** Puts exact times on a past day through the real rules: the employee files a correction, HR approves it. */
async function worked(employee: { id: string }, date: string, timeIn: string, timeOut: string) {
  const [{ id }] = await call<{ id: string }>(employee, "select rentals.request_correction($1, $2, $3, 'Forgot to clock, made up for the test') as id", [date, timeIn, timeOut]);
  await call(cast.hr, "select rentals.decide_correction($1, true)", [id]);
  return id;
}
const schedule = (employee: string, date: string, shift = dayShift) => call(cast.hr, "select rentals.set_schedule($1, $2, $2, $3)", [employee, date, shift]);

describe("rule 57: shifts and schedules", () => {
  it("a shift has a start, an end and a break; a night shift ends the next day", async () => {
    expect(await call(cast.hr, "select rentals.shift_minutes('08:00', '17:00', 60) as day, rentals.shift_minutes('22:00', '06:00', 60) as night, rentals.shift_minutes('00:00', '00:00', 0) as full")).toEqual([{ day: 480, night: 420, full: 1440 }]);
    await expect(call(cast.hr, "select rentals.save_shift(null, 'All break', '08:00', '09:00', 60)")).rejects.toThrow(/break is as long as the shift/);
    await expect(call(cast.hr, "select rentals.save_shift(null, 'day', '09:00', '18:00', 60)")).rejects.toThrow(/already has that name/);
    await expect(call(cast.hr, "select rentals.save_shift(null, 'X', '09:00', '18:00', 60)")).rejects.toThrow(/2 to 80 characters/);
  });

  it("a schedule assigns one shift to one employee on one date, and a second one for the same date replaces it", async () => {
    const date = manilaDay(40);
    expect(await schedule(worker, date)).toEqual([{ set_schedule: 1 }]);
    await schedule(worker, date, nightShift);
    expect(await db.sql.query("select shift_id, start_time::text, end_time::text, break_minutes from rentals.schedules where employee_id = $1 and work_date = $2", [worker, date])).toEqual([
      { shift_id: nightShift, start_time: "22:00:00", end_time: "06:00:00", break_minutes: 60 },
    ]);
    // The unique constraint holds on every connection.
    await expect(db.sql.query("insert into rentals.schedules (employee_id, work_date, shift_id, start_time, end_time, break_minutes) values ($1, $2, $3, '08:00', '17:00', 60)", [worker, date, dayShift])).rejects.toThrow(/schedules_one_per_day/);
  });

  it("a range can be limited to days of the week; clearing makes days off", async () => {
    // 2027-03-01 is a Monday. Monday to Friday of two weeks is ten days.
    expect(await call(cast.hr, "select rentals.set_schedule($1, date '2027-03-01', date '2027-03-14', $2, '{1,2,3,4,5}') as n", [other, dayShift])).toEqual([{ n: 10 }]);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.schedules where employee_id = $1 and extract(isodow from work_date) in (6, 7)", [other])).n).toBe(0);
    expect(await call(cast.hr, "select rentals.clear_schedule($1, date '2027-03-08', date '2027-03-14') as n", [other])).toEqual([{ n: 5 }]);
    await expect(call(cast.hr, "select rentals.set_schedule($1, date '2027-01-01', date '2027-12-31', $2)", [other, dayShift])).rejects.toThrow(/at most three months/);
  });

  it("changing a shift later does not change days already scheduled", async () => {
    const [{ id }] = await call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Morning', '06:00', '12:00', 0) as id");
    const date = manilaDay(41);
    await schedule(worker, date, id);
    await call(cast.hr, "select rentals.save_shift($1, 'Morning', '07:00', '13:00', 30)", [id]);
    expect(await one("select start_time::text, break_minutes from rentals.schedules where employee_id = $1 and work_date = $2", [worker, date])).toEqual({ start_time: "06:00:00", break_minutes: 0 });
  });

  it("only hr and the admin change shifts, schedules, holidays and HR settings", async () => {
    for (const actor of [cast.payroll, cast.supervisor, cast.employee, ...outsiders()]) {
      await expect(call(actor, "select rentals.save_shift(null, 'Mine', '08:00', '17:00', 60)")).rejects.toThrow(/Only HR changes shifts/);
      await expect(call(actor, "select rentals.set_schedule($1, current_date, current_date, $2)", [worker, dayShift])).rejects.toThrow(/Only HR sets schedules/);
      await expect(call(actor, "select rentals.clear_schedule($1, current_date, current_date)", [worker])).rejects.toThrow(/Only HR sets schedules/);
      await expect(call(actor, "select rentals.save_holiday(current_date, 'My day off', 'regular')")).rejects.toThrow(/Only HR changes the holidays/);
      await expect(call(actor, "select rentals.remove_holiday(current_date)")).rejects.toThrow(/Only HR changes the holidays/);
      await expect(call(actor, "select rentals.set_hr_settings('{\"late_grace_minutes\": 60}')")).rejects.toThrow(/Only HR changes HR settings/);
    }
    await expect(call("anon", "select rentals.save_shift(null, 'Mine', '08:00', '17:00', 60)")).rejects.toThrow(/permission denied/);
  });
});

describe("rule 58: holidays", () => {
  it("HR lists regular and special days; one per date; none ships with the product", async () => {
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.holidays")).n).toBe(0);
    await call(cast.hr, "select rentals.save_holiday(date '2027-01-01', 'New Year (test)', 'regular')");
    await call(cast.hr, "select rentals.save_holiday(date '2027-01-01', 'New Year (test)', 'special')");
    expect(await db.sql.query("select kind from rentals.holidays where holiday_date = date '2027-01-01'")).toEqual([{ kind: "special" }]);
    await expect(call(cast.hr, "select rentals.save_holiday(date '2027-01-02', 'Bank day', 'bank')")).rejects.toThrow(/regular or a special day/);
    await call(cast.hr, "select rentals.remove_holiday(date '2027-01-01')");
    await expect(call(cast.hr, "select rentals.remove_holiday(date '2027-01-01')")).rejects.toThrow(/no holiday on that date/);
  });
});

describe("rule 59: clocking in and out", () => {
  it("an employee clocks in once, has at most one open record, and clocks out; the location is kept when the browser gave one", async () => {
    const [{ id }] = await call<{ id: string }>(cast.colleague, "select rentals.clock_in(14.5995, 120.9842) as id");
    expect(await one("select employee_id, work_date::text, clock_out, clock_in_lat::float8 as lat, clock_in_lng::float8 as lng, clock_in = effective_in as same from rentals.attendance where id = $1", [id])).toEqual({
      employee_id: other, work_date: manilaDay(0), clock_out: null, lat: 14.5995, lng: 120.9842, same: true,
    });
    await expect(call(cast.colleague, "select rentals.clock_in()")).rejects.toThrow(/already clocked in/);
    const [{ state }] = await call<{ state: { open: { id: string } | null; record_location: boolean } }>(cast.colleague, "select rentals.clock_state() as state");
    expect(state.open?.id).toBe(id);
    expect(state.record_location).toBe(true);
    // The unique index is what holds "one open record", on every connection.
    await expect(db.sql.query("select set_config('rentals.attendance_rule', 'on', false)").then(() => db.sql.query("insert into rentals.attendance (employee_id, work_date, clock_in, effective_in) values ($1, current_date + 400, now(), now())", [other]))).rejects.toThrow(/attendance_one_open/);
    await db.sql.query("select set_config('rentals.attendance_rule', '', false)");

    await call(cast.colleague, "select rentals.clock_out()");
    const row = await one<{ done: boolean; lat: number | null }>("select clock_out is not null and effective_out = clock_out as done, clock_out_lat::float8 as lat from rentals.attendance where id = $1", [id]);
    expect(row).toEqual({ done: true, lat: null });
    await expect(call(cast.colleague, "select rentals.clock_out()")).rejects.toThrow(/not clocked in/);
    await expect(call(cast.colleague, "select rentals.clock_in()")).rejects.toThrow(/already an attendance record for that day/);
  });

  it("with the location setting off, a location that is sent is not kept", async () => {
    await call(cast.hr, "select rentals.set_hr_settings('{\"record_location\": false}')");
    const [{ id }] = await call<{ id: string }>(cast.supervisor, "select rentals.clock_in(14.5995, 120.9842) as id");
    expect(await one("select clock_in_lat, clock_in_lng from rentals.attendance where id = $1", [id])).toEqual({ clock_in_lat: null, clock_in_lng: null });
    await call(cast.supervisor, "select rentals.clock_out(14.5995, 120.9842)");
    await call(cast.hr, "select rentals.set_hr_settings('{\"record_location\": true}')");
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'hr_settings.changed' and record_id = 'record_location'")).n).toBe(2);
  });

  it("the day of a clock-in is the day of the schedule that starts within six hours of it, else today", async () => {
    const login = { id: await db.createUser("night.worker@example.test", { role: "employee" }) };
    const record = await kit.employee({ name: "Night Worker", login });
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    // A night shift that started yesterday at 23:59 is within six hours until 05:59; one that starts
    // tomorrow at 00:00 is within six hours from 18:00. Between those hours neither is, and the day is today.
    const [{ id: late }] = await call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Late night', '23:59', '07:00', 0) as id");
    const [{ id: early }] = await call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Midnight', '00:00', '08:00', 0) as id");
    await schedule(record, manilaDay(-1), late);
    await schedule(record, manilaDay(1), early);
    const expected = hour < 6 ? manilaDay(-1) : hour >= 18 ? manilaDay(1) : manilaDay(0);
    const [{ id }] = await call<{ id: string }>(login, "select rentals.clock_in() as id");
    expect((await one<{ work_date: string }>("select work_date::text from rentals.attendance where id = $1", [id])).work_date).toBe(expected);
  });

  it("a login with no employee record, an inactive employee and a visitor cannot clock in", async () => {
    for (const actor of [cast.tenant, cast.staff, cast.hr]) await expect(call(actor, "select rentals.clock_in()")).rejects.toThrow(/not linked to an employee record/);
    await expect(call("anon", "select rentals.clock_in()")).rejects.toThrow(/permission denied/);
    const login = { id: await db.createUser("left@example.test", { role: "employee" }) };
    const record = await kit.employee({ name: "Left Already", login });
    await db.sql.query("update rentals.employees set status = 'inactive' where id = $1", [record]);
    await expect(call(login, "select rentals.clock_in()")).rejects.toThrow(/inactive/);
  });
});

describe("rule 60: an employee cannot edit attendance; a correction is filed and decided, and the original times are kept", () => {
  it("nobody writes attendance directly, the clocked times never change, and a record is never deleted", async () => {
    const record = await one<{ id: string }>("select id from rentals.attendance where employee_id = $1 and clock_in is not null", [other]);
    for (const actor of [cast.colleague, cast.hr, cast.admin, cast.supervisor, cast.payroll]) {
      await expect(call(actor, "update rentals.attendance set clock_in = now() where id = $1", [record.id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.attendance (employee_id, work_date, effective_in) values ($1, current_date - 5, now())", [other])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.attendance where id = $1", [record.id])).rejects.toThrow(/permission denied/);
    }
    await expect(db.sql.query("update rentals.attendance set effective_in = now() - interval '1 hour' where id = $1", [record.id])).rejects.toThrow(/only by clocking in and out/);
    await expect(db.sql.query("delete from rentals.attendance where id = $1", [record.id])).rejects.toThrow(/not deleted/);
    await db.sql.query("select set_config('rentals.attendance_rule', 'on', false)");
    await expect(db.sql.query("update rentals.attendance set clock_in = clock_in - interval '1 hour' where id = $1", [record.id])).rejects.toThrow(/kept as they were/);
    await expect(db.sql.query("update rentals.attendance set clock_out = clock_out + interval '1 hour' where id = $1", [record.id])).rejects.toThrow(/kept as they were/);
    await db.sql.query("select set_config('rentals.attendance_rule', '', false)");
  });

  it("an approved correction sets the times that count and keeps the clocked times; the audit row holds no time (rule 69)", async () => {
    const today = manilaDay(0);
    const before = await one<{ clock_in: string; clock_out: string }>("select clock_in::text, clock_out::text from rentals.attendance where employee_id = $1 and work_date = $2", [other, today]);
    const [{ id }] = await call<{ id: string }>(cast.colleague, "select rentals.request_correction($1, '00:00', '00:01', 'Clocked in on the wrong phone') as id", [today]);
    await expect(call(cast.colleague, "select rentals.request_correction($1, '00:00', '00:01', 'Clocked in on the wrong phone')", [today])).rejects.toThrow(/already waiting/);
    await call(cast.hr, "select rentals.decide_correction($1, true, 'Checked with the guard')", [id]);
    const after = await one<{ clock_in: string; clock_out: string; effective_in: string; effective_out: string; correction_id: string }>(
      "select clock_in::text, clock_out::text, effective_in, effective_out, correction_id from rentals.attendance where employee_id = $1 and work_date = $2", [other, today]);
    expect({ clock_in: after.clock_in, clock_out: after.clock_out }).toEqual(before);
    expect(new Date(after.effective_in).toISOString()).toBe(manilaInstant(today, "00:00"));
    expect(new Date(after.effective_out).toISOString()).toBe(manilaInstant(today, "00:01"));
    expect(after.correction_id).toBe(id);
    const audit = await one<{ before: unknown; after: unknown; actor_id: string }>("select before, after, actor_id from rentals.audit_log where action = 'attendance_correction.approved' and record_id = $1", [id]);
    expect(audit).toEqual({ before: null, after: { employee_id: other, work_date: today }, actor_id: cast.hr.id });
    await expect(call(cast.hr, "select rentals.decide_correction($1, false, 'Changed my mind')", [id])).rejects.toThrow(/already decided/);
    await expect(db.sql.query("update rentals.attendance_corrections set status = 'declined' where id = $1", [id])).rejects.toThrow(/already decided/);
  });

  it("a correction for a day with no record makes one; a declined correction changes nothing and needs a reason", async () => {
    const date = manilaDay(-20);
    const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_correction($1, '08:00', '17:00', 'The site had no signal') as id", [date]);
    await expect(call(cast.supervisor, "select rentals.decide_correction($1, false, '')", [id])).rejects.toThrow(/why it is declined/);
    await call(cast.supervisor, "select rentals.decide_correction($1, false, 'You were on leave that day')", [id]);
    expect(await db.sql.query("select 1 from rentals.attendance where employee_id = $1 and work_date = $2", [worker, date])).toEqual([]);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'attendance_correction.approved' and record_id = $1", [id])).n).toBe(0);
    await worked(cast.employee, date, "08:00", "17:00");
    expect(await one("select clock_in, clock_out, effective_out > effective_in as ok from rentals.attendance where employee_id = $1 and work_date = $2", [worker, date])).toEqual({ clock_in: null, clock_out: null, ok: true });
  });

  it("a supervisor decides for their own team only; nobody decides their own; HR decides for everyone; HR may file for an employee", async () => {
    const date = manilaDay(-21);
    const [{ id: mine }] = await call<{ id: string }>(cast.employee, "select rentals.request_correction($1, '08:00', '17:00', 'Forgot to clock in') as id", [date]);
    const [{ id: theirs }] = await call<{ id: string }>(cast.colleague, "select rentals.request_correction($1, '08:00', '17:00', 'Forgot to clock in') as id", [date]);
    const [{ id: bossOwn }] = await call<{ id: string }>(cast.supervisor, "select rentals.request_correction($1, '08:00', '17:00', 'Forgot to clock in') as id", [date]);
    await expect(call(cast.employee, "select rentals.decide_correction($1, true)", [mine])).rejects.toThrow(/cannot decide your own request/);
    await expect(call(cast.colleague, "select rentals.decide_correction($1, true)", [mine])).rejects.toThrow(/could not be found/);
    await expect(call(cast.supervisor, "select rentals.decide_correction($1, true)", [theirs])).rejects.toThrow(/could not be found/);
    await expect(call(cast.supervisor, "select rentals.decide_correction($1, true)", [bossOwn])).rejects.toThrow(/cannot decide your own request/);
    for (const actor of [cast.payroll, ...outsiders()]) await expect(call(actor, "select rentals.decide_correction($1, true)", [mine])).rejects.toThrow(/could not be found/);
    await expect(call("anon", "select rentals.decide_correction($1, true)", [mine])).rejects.toThrow(/permission denied/);
    await call(cast.supervisor, "select rentals.decide_correction($1, true)", [mine]);
    await call(cast.hr, "select rentals.decide_correction($1, true)", [theirs]);
    await call(cast.admin, "select rentals.decide_correction($1, true)", [bossOwn]);

    // HR files one for an employee with no login; an employee cannot file for someone else.
    const noLogin = await kit.employee({ name: "No Login" });
    await call(cast.hr, "select rentals.request_correction($1, '09:00', '18:00', 'Reported by phone', $2)", [date, noLogin]);
    await expect(call(cast.employee, "select rentals.request_correction($1, '09:00', '18:00', 'Doing a favour', $2)", [manilaDay(-22), other])).rejects.toThrow(/for yourself only/);
    await expect(call(cast.tenant, "select rentals.request_correction($1, '09:00', '18:00', 'Not an employee')", [date])).rejects.toThrow(/not linked to an employee record/);
  });

  it("checks the date, the times and the reason", async () => {
    await expect(call(cast.employee, "select rentals.request_correction($1, '08:00', '17:00', 'Tomorrow already')", [manilaDay(1)])).rejects.toThrow(/cannot be in the future/);
    await expect(call(cast.employee, "select rentals.request_correction($1, '08:00', '17:00', 'No')", [manilaDay(-3)])).rejects.toThrow(/5 to 500 characters/);
    await expect(call(cast.employee, "select rentals.request_correction($1, null, '17:00', 'No time in given')", [manilaDay(-3)])).rejects.toThrow(/time in and the time out/);
    // 00:00 to 00:00 is read as a full day ending tomorrow, which has not happened yet for today.
    await expect(call(cast.employee, "select rentals.request_correction($1, '00:00', '00:00', 'A whole day, not over')", [manilaDay(0)])).rejects.toThrow(/has not happened yet/);
  });
});

describe("rule 61: late, undertime and absence are computed from the schedule and the attendance (hand-worked)", () => {
  it("08:00 to 17:00 with a 60 minute break; in 08:17, out 17:45: late 17, undertime 0, regular 463, extra 45", async () => {
    const date = manilaDay(-10);
    await schedule(worker, date);
    await worked(cast.employee, date, "08:17", "17:45");
    // scheduled 9 h - 1 h break = 480. late = 08:17 - 08:00 = 17. regular = 480 - 17 - 0 = 463. extra = 17:45 - 17:00 = 45.
    expect(await summary(cast.employee, worker, date)).toMatchObject({ scheduled: true, scheduled_minutes: 480, complete: true, late_minutes: 17, undertime_minutes: 0, regular_minutes: 463, extra_minutes: 45, absent: false });
  });

  it("in 07:50, out 15:30: early arrival is not counted, undertime 90, regular 390", async () => {
    const date = manilaDay(-11);
    await schedule(worker, date);
    await worked(cast.employee, date, "07:50", "15:30");
    // undertime = 17:00 - 15:30 = 90. regular = 480 - 0 - 90 = 390. Nothing after 17:00, so extra 0.
    expect(await summary(cast.employee, worker, date)).toMatchObject({ late_minutes: 0, undertime_minutes: 90, regular_minutes: 390, extra_minutes: 0 });
  });

  it("a night shift 22:00 to 06:00 with a 60 minute break; in 22:05, out 06:00 the next day: late 5, regular 415", async () => {
    const date = manilaDay(-12);
    await schedule(worker, date, nightShift);
    await worked(cast.employee, date, "22:05", "06:00");
    // scheduled 8 h - 1 h = 420. late 5. regular = 420 - 5 = 415.
    expect(await summary(cast.employee, worker, date)).toMatchObject({ scheduled_minutes: 420, late_minutes: 5, undertime_minutes: 0, regular_minutes: 415, extra_minutes: 0 });
  });

  it("scheduled and no attendance on a past day is an absence; a day off is not; a day that has not passed is not", async () => {
    const past = manilaDay(-13);
    await schedule(worker, past);
    expect(await summary(cast.employee, worker, past)).toMatchObject({ scheduled: true, absent: true, complete: false, regular_minutes: 0, late_minutes: 0 });
    expect(await summary(cast.employee, worker, manilaDay(-14))).toMatchObject({ scheduled: false, absent: false, regular_minutes: 0 });
    const future = manilaDay(5);
    await schedule(worker, future);
    expect(await summary(cast.employee, worker, future)).toMatchObject({ scheduled: true, absent: false });
  });

  it("the grace minutes forgive a small lateness in full and leave a larger one as it is", async () => {
    const small = manilaDay(-15);
    const large = manilaDay(-16);
    await schedule(worker, small);
    await schedule(worker, large);
    await worked(cast.employee, small, "08:08", "17:00");
    await worked(cast.employee, large, "08:17", "17:00");
    expect(await summary(cast.employee, worker, small)).toMatchObject({ late_minutes: 8, regular_minutes: 472 });
    await call(cast.hr, "select rentals.set_hr_settings('{\"late_grace_minutes\": 10}')");
    // 8 minutes is within 10: not late, 480 regular. 17 minutes is beyond it: late 17, 463 regular.
    expect(await summary(cast.employee, worker, small)).toMatchObject({ late_minutes: 0, regular_minutes: 480 });
    expect(await summary(cast.employee, worker, large)).toMatchObject({ late_minutes: 17, regular_minutes: 463 });
    await call(cast.hr, "select rentals.set_hr_settings('{\"late_grace_minutes\": 0}')");
    await expect(call(cast.hr, "select rentals.set_hr_settings('{\"late_grace_minutes\": 500}')")).rejects.toThrow(/at most 120/);
    await expect(call(cast.hr, "select rentals.set_hr_settings('{\"minimum_wage\": 1}')")).rejects.toThrow(/Unknown HR setting/);
  });

  it("arriving after the shift has ended is late for the whole shift and never more", async () => {
    const date = manilaDay(-17);
    await schedule(worker, date);
    await worked(cast.employee, date, "18:00", "19:00");
    // late = 10 h, capped at the 480 scheduled. Nothing regular. extra = 19:00 - 17:00 = 120.
    expect(await summary(cast.employee, worker, date)).toMatchObject({ late_minutes: 480, undertime_minutes: 0, regular_minutes: 0, extra_minutes: 120 });
  });
});

describe("rule 62: overtime counts only when a request for it was approved", () => {
  it("45 extra minutes: 0 counted with no request, 0 while pending, 30 with 30 approved, 45 with 60 approved, 0 when declined", async () => {
    const date = manilaDay(-10); // in 08:17, out 17:45 above: 45 extra minutes
    expect(await summary(cast.employee, worker, date)).toMatchObject({ extra_minutes: 45, approved_overtime_minutes: 0, overtime_minutes: 0, overtime_kind: "ordinary" });
    const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_overtime($1, 30, 'Month-end closing') as id", [date]);
    expect(await summary(cast.employee, worker, date)).toMatchObject({ extra_minutes: 45, overtime_minutes: 0 });
    await expect(call(cast.employee, "select rentals.request_overtime($1, 60, 'Month-end closing')", [date])).rejects.toThrow(/already an overtime request/);
    await call(cast.supervisor, "select rentals.decide_overtime($1, true)", [id]);
    expect(await summary(cast.employee, worker, date)).toMatchObject({ extra_minutes: 45, approved_overtime_minutes: 30, overtime_minutes: 30 });

    const second = manilaDay(-18);
    await schedule(worker, second);
    await worked(cast.employee, second, "08:00", "17:45");
    const [{ id: more }] = await call<{ id: string }>(cast.employee, "select rentals.request_overtime($1, 60, 'Inventory count') as id", [second]);
    await call(cast.hr, "select rentals.decide_overtime($1, true)", [more]);
    // 60 approved but only 45 worked: 45 counts.
    expect(await summary(cast.employee, worker, second)).toMatchObject({ extra_minutes: 45, approved_overtime_minutes: 60, overtime_minutes: 45 });

    const third = manilaDay(-19);
    await schedule(worker, third);
    await worked(cast.employee, third, "08:00", "18:00");
    const [{ id: refused }] = await call<{ id: string }>(cast.employee, "select rentals.request_overtime($1, 60, 'Stayed to finish') as id", [third]);
    await expect(call(cast.supervisor, "select rentals.decide_overtime($1, false)", [refused])).rejects.toThrow(/why it is declined/);
    await call(cast.supervisor, "select rentals.decide_overtime($1, false, 'Not agreed beforehand')", [refused]);
    // The extra hour is recorded, and not counted.
    expect(await summary(cast.employee, worker, third)).toMatchObject({ extra_minutes: 60, approved_overtime_minutes: 0, overtime_minutes: 0 });
  });

  it("work on a day off or a holiday is extra time, of the kind of that day (rule 58)", async () => {
    const restDay = manilaDay(-23);
    await worked(cast.employee, restDay, "09:00", "12:00");
    const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_overtime($1, 180, 'Emergency repair') as id", [restDay]);
    await call(cast.supervisor, "select rentals.decide_overtime($1, true)", [id]);
    expect(await summary(cast.employee, worker, restDay)).toMatchObject({ scheduled: false, regular_minutes: 0, extra_minutes: 180, overtime_minutes: 180, overtime_kind: "rest_day", holiday_kind: null });
    await call(cast.hr, "select rentals.save_holiday($1, 'Founding day (test)', 'special')", [restDay]);
    expect(await summary(cast.employee, worker, restDay)).toMatchObject({ overtime_kind: "special_holiday", holiday_kind: "special" });
    await call(cast.hr, "select rentals.save_holiday($1, 'Founding day (test)', 'regular')", [restDay]);
    expect(await summary(cast.employee, worker, restDay)).toMatchObject({ overtime_kind: "regular_holiday", holiday_kind: "regular" });
    await call(cast.hr, "select rentals.remove_holiday($1)", [restDay]);
  });

  it("the same people decide overtime as corrections, and a decided request is final", async () => {
    const date = manilaDay(3);
    const [{ id }] = await call<{ id: string }>(cast.employee, "select rentals.request_overtime($1, 120, 'Planned stock take') as id", [date]);
    await expect(call(cast.employee, "select rentals.decide_overtime($1, true)", [id])).rejects.toThrow(/cannot decide your own request/);
    for (const actor of [cast.colleague, cast.payroll, ...outsiders()]) await expect(call(actor, "select rentals.decide_overtime($1, true)", [id])).rejects.toThrow(/could not be found/);
    await call(cast.supervisor, "select rentals.decide_overtime($1, true)", [id]);
    await expect(call(cast.hr, "select rentals.decide_overtime($1, false, 'Too late')", [id])).rejects.toThrow(/already decided/);
    await expect(db.sql.query("delete from rentals.overtime_requests where id = $1", [id])).rejects.toThrow(/not deleted/);
    await expect(call(cast.employee, "select rentals.request_overtime($1, 0, 'No minutes')", [manilaDay(4)])).rejects.toThrow(/1 minute to 16 hours/);
    await expect(call(cast.employee, "select rentals.request_overtime($1, 60, 'Far ahead')", [manilaDay(90)])).rejects.toThrow(/up to a month ahead/);
    await expect(call(cast.employee, "select rentals.request_overtime($1, 60, 'For a colleague', $2)", [manilaDay(4), other])).rejects.toThrow(/for yourself only/);
  });
});

describe("RLS, per table and per role", () => {
  const count = async (actor: Actor, table: string, employee?: string) =>
    (await call(actor, `select 1 from rentals.${table}${employee ? " where employee_id = $1" : ""}`, employee ? [employee] : [])).length;

  for (const table of ["schedules", "attendance", "attendance_corrections", "overtime_requests"]) {
    it(`${table}: hr, payroll and the admin read everyone's; a supervisor their team's; an employee their own; a colleague, office staff, a caretaker and a tenant none`, async () => {
      for (const actor of [cast.hr, cast.payroll, cast.admin]) {
        expect(await count(actor, table, worker)).toBeGreaterThan(0);
        expect(await count(actor, table, other)).toBeGreaterThanOrEqual(table === "overtime_requests" ? 0 : 1);
      }
      expect(await count(cast.supervisor, table, worker)).toBeGreaterThan(0);
      expect(await count(cast.supervisor, table, other)).toBe(0);
      expect(await count(cast.employee, table, worker)).toBeGreaterThan(0);
      expect(await count(cast.employee, table, other)).toBe(0);
      expect(await count(cast.employee, table, boss)).toBe(0);
      expect(await count(cast.colleague, table, worker)).toBe(0);
      for (const actor of outsiders()) expect(await count(actor, table)).toBe(0);
      await expect(call("anon", `select 1 from rentals.${table}`)).rejects.toThrow(/permission denied/);
    });

    it(`${table}: no signed-in role writes the table directly`, async () => {
      for (const actor of [cast.admin, cast.hr, cast.payroll, cast.supervisor, cast.employee, cast.staff]) {
        await expect(call(actor, `update rentals.${table} set updated_at = now()`)).rejects.toThrow(/permission denied/);
        await expect(call(actor, `delete from rentals.${table}`)).rejects.toThrow(/permission denied/);
        await expect(call(actor, `insert into rentals.${table} (employee_id, work_date) values ($1, current_date)`, [worker])).rejects.toThrow(/permission denied/);
      }
    });
  }

  it("attendance_summary: the same people as the attendance table, and nobody else", async () => {
    const date = manilaDay(-10);
    for (const actor of [cast.hr, cast.payroll, cast.admin, cast.supervisor, cast.employee]) expect((await summary(actor, worker, date)).regular_minutes).toBe(463);
    for (const actor of [cast.colleague, ...outsiders()]) await expect(summary(actor, worker, date)).rejects.toThrow(/cannot see that person's attendance/);
    await expect(summary("anon", worker, date)).rejects.toThrow(/permission denied/);
    await expect(call(cast.hr, "select * from rentals.attendance_summary($1, date '2026-01-01', date '2026-12-31')", [worker])).rejects.toThrow(/at most three months/);
    // The unchecked function behind it is not callable by anyone signed in.
    await expect(call(cast.admin, "select * from rentals.attendance_days($1, current_date, current_date)", [worker])).rejects.toThrow(/permission denied/);
  });

  it("shifts and holidays: read by anyone with an employee record or an HR role; office staff, a caretaker and a tenant read none", async () => {
    await call(cast.hr, "select rentals.save_holiday(date '2027-06-12', 'A day (test)', 'regular')");
    for (const table of ["shifts", "holidays"]) {
      for (const actor of [cast.hr, cast.payroll, cast.admin, cast.supervisor, cast.employee, cast.colleague]) expect(await count(actor, table), table).toBeGreaterThan(0);
      for (const actor of outsiders()) expect(await count(actor, table), table).toBe(0);
      await expect(call("anon", `select 1 from rentals.${table}`)).rejects.toThrow(/permission denied/);
      for (const actor of [cast.admin, cast.hr, cast.employee]) {
        await expect(call(actor, `update rentals.${table} set name = 'Changed'`)).rejects.toThrow(/permission denied/);
        await expect(call(actor, `delete from rentals.${table}`)).rejects.toThrow(/permission denied/);
      }
    }
  });

  it("hr_settings: read by HR roles only, written by nobody directly", async () => {
    for (const actor of [cast.hr, cast.payroll, cast.admin, cast.supervisor]) expect(await count(actor, "hr_settings")).toBe(2);
    for (const actor of [cast.employee, ...outsiders()]) expect(await count(actor, "hr_settings")).toBe(0);
    await expect(call("anon", "select 1 from rentals.hr_settings")).rejects.toThrow(/permission denied/);
    for (const actor of [cast.admin, cast.hr]) await expect(call(actor, "update rentals.hr_settings set value = '99'::jsonb")).rejects.toThrow(/permission denied/);
    expect(await db.sql.query("select key, value from rentals.hr_settings order by key")).toEqual([
      { key: "late_grace_minutes", value: 0 },
      { key: "record_location", value: true },
    ]);
  });

  it("an employee with no record, or a stranger's id, gets nothing from clock_state", async () => {
    expect(await call(cast.tenant, "select rentals.clock_state() as state")).toEqual([{ state: null }]);
    expect(await call(cast.hr, "select rentals.can_see_employee($1) as yes", [randomUUID()])).toEqual([{ yes: true }]);
    expect(await call(cast.colleague, "select rentals.can_see_employee($1) as no", [worker])).toEqual([{ no: false }]);
  });
});
