// SPEC-07 section 8, test 12, for the HR system's two metrics:
//   attendance_pct = days present ÷ scheduled working days × 100, all current employees
//   late_count     = late arrivals in the week
// The figures below are worked out by hand from the attendance typed in each test.
import { describe, expect, it } from "vitest";
import { saveAttendance } from "@/lib/attendance";
import { setSetting } from "@/lib/db-core";
import { monthlyReport } from "@/lib/reports";
import { kpiRoute } from "@/lib/suite-endpoints";
import { addHoliday, fixture, TODAY, type Fixture } from "./helpers";
import { approvedLeave, NOON, signedGet, testSuite } from "./suite-helpers";

// TODAY is Wed 15 July 2026. The week under test: Mon 6 to Sun 12 July, with Thu 9 a holiday.
const WEEK = "2026-07-06";

async function ask(f: Fixture, week: string, now: string = NOON) {
  const response = await kpiRoute(testSuite(f.db, now))(await signedGet("kpi", `/api/suite/kpi?week=${week}`, now));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  return (await response.json()) as { week: string; complete: boolean; values: Record<string, number> };
}

const clockIn = (f: Fixture, employee_id: number, date: string, time_in: string, time_out: string | null = null) =>
  saveAttendance(f.db, { employee_id, date, time_in, time_out, note: null }, { today: TODAY });

/**
 *                 Mon 6   Tue 7   Wed 8   Thu 9      Fri 10    Sat 11   Sun 12   scheduled  present  late
 * A  Mon–Fri 9:00  09:00   09:20L  absent  holiday*   on leave  rest     rest         4         2      1
 * B  Mon–Sat 7:00  07:00   07:05L  06:55   holiday    07:00     07:30L   rest*        5         5      2
 * C  Mon–Fri 9:00  (hired Wed 8)   09:00   holiday    absent    rest     rest         2         1      0
 * D  resigned 3 July: not a current employee, not counted
 * E  resigned 10 July (worked Mon–Wed, late Tue): not a current employee, not counted
 *    * A worked the holiday and B worked Sunday: rest-day and holiday work is in neither number.
 *                                                                            total    11         8      3
 * attendance_pct = 8 ÷ 11 × 100 = 72.727… → 72.7        late_count = 3
 */
async function seededWeek(): Promise<Fixture & { a: number; b: number; c: number }> {
  const f = await fixture();
  await addHoliday(f.db, "2026-07-09");
  const a = await f.addEmployee({ no: "A" });
  const b = await f.addEmployee({ no: "B", schedule: f.early });
  const c = await f.addEmployee({ no: "C", hired: "2026-07-08" });
  await f.addEmployee({ no: "D", separated: "2026-07-03" });
  const e = await f.addEmployee({ no: "E", separated: "2026-07-10" });

  await clockIn(f, a, "2026-07-06", "09:00", "18:00");
  await clockIn(f, a, "2026-07-07", "09:20", "18:00");
  await clockIn(f, a, "2026-07-09", "09:30", "15:00"); // holiday work
  await approvedLeave(f.db, a, f.vacation, "2026-07-10", "2026-07-10");

  await clockIn(f, b, "2026-07-06", "07:00", "16:00");
  await clockIn(f, b, "2026-07-07", "07:05", "16:00");
  await clockIn(f, b, "2026-07-08", "06:55", "16:00");
  await clockIn(f, b, "2026-07-10", "07:00"); // no time-out: still present
  await clockIn(f, b, "2026-07-11", "07:30", "16:00");
  await clockIn(f, b, "2026-07-12", "08:00", "12:00"); // Sunday, a rest day

  await clockIn(f, c, "2026-07-08", "09:00", "18:00");

  await clockIn(f, e, "2026-07-06", "09:00", "18:00");
  await clockIn(f, e, "2026-07-07", "09:45", "18:00");
  await clockIn(f, e, "2026-07-08", "09:00", "18:00");
  return { ...f, a, b, c };
}

describe("12. KPI endpoint: attendance_pct and late_count", () => {
  it("matches the hand-worked figures for a seeded week", async () => {
    const f = await seededWeek();
    expect(await ask(f, WEEK)).toEqual({ week: "2026-07-06", complete: true, values: { attendance_pct: 72.7, late_count: 3 } });
  });

  it("agrees with the app's own monthly report for the same people", async () => {
    // The first full week of the month for one person: the report's columns are the same counts.
    const f = await fixture();
    const a = await f.addEmployee({ hired: "2026-06-01" });
    await clockIn(f, a, "2026-06-01", "09:00", "18:00");
    await clockIn(f, a, "2026-06-02", "09:10", "18:00");
    await clockIn(f, a, "2026-06-04", "08:55", "18:00");
    const [row] = await monthlyReport(f.db, "2026-06", "2026-06-08");
    expect(row).toMatchObject({ working_days: 5, days_present: 3, late_count: 1 });
    expect((await ask(f, "2026-06-01")).values).toEqual({ attendance_pct: 60, late_count: 1 });
  });

  it("counts a late arrival only above the grace period", async () => {
    const f = await fixture();
    await setSetting(f.db, "late_grace_mins", "10");
    const a = await f.addEmployee();
    await clockIn(f, a, "2026-07-06", "09:10", "18:00"); // within grace: not late
    await clockIn(f, a, "2026-07-07", "09:11", "18:00"); // late
    await clockIn(f, a, "2026-07-08", "09:00", "18:00");
    await clockIn(f, a, "2026-07-09", "08:50", "18:00");
    await clockIn(f, a, "2026-07-10", "09:30", "18:00"); // late
    // 5 of 5 scheduled days present, 2 late.
    expect((await ask(f, WEEK)).values).toEqual({ attendance_pct: 100, late_count: 2 });
  });

  it("answers complete: false while the week is still running, counting only the days that are over", async () => {
    const f = await seededWeek();
    // Week of Mon 13 July, asked on Wed 15: Mon and Tue are over.
    //   A: Mon present, Tue absent · B: Mon present, Tue present (late) · C: Mon present, Tue absent → 4 of 6 = 66.666… → 66.7
    await clockIn(f, f.a, "2026-07-13", "09:00", "18:00");
    await clockIn(f, f.b, "2026-07-13", "07:00", "16:00");
    await clockIn(f, f.b, "2026-07-14", "07:01", "16:00");
    await clockIn(f, f.c, "2026-07-13", "08:59", "18:00");
    expect(await ask(f, "2026-07-13")).toEqual({ week: "2026-07-13", complete: false, values: { attendance_pct: 66.7, late_count: 1 } });
  });

  it("turns complete at midnight in Manila, not in UTC", async () => {
    const f = await seededWeek();
    // Sunday 12 July, 11:30 PM in Manila: the week has not ended, Sunday itself is not counted yet.
    const sundayNight = await ask(f, WEEK, "2026-07-12T15:30:00.000Z");
    expect(sundayNight.complete).toBe(false);
    expect(sundayNight.values).toEqual({ attendance_pct: 72.7, late_count: 3 });
    // Monday 13 July, 12:30 AM in Manila (still Sunday in UTC).
    expect((await ask(f, WEEK, "2026-07-12T16:30:00.000Z")).complete).toBe(true);
  });

  it("leaves a metric out when it cannot be worked out; it is never sent as zero", async () => {
    const f = await seededWeek();
    // A week that has not started: nothing to count.
    const future = await ask(f, "2026-07-20");
    expect(future).toEqual({ week: "2026-07-20", complete: false, values: {} });
    expect("attendance_pct" in future.values).toBe(false);
    expect("late_count" in future.values).toBe(false);
    // A finished week before anyone was hired: no scheduled working day, so no percentage and no count.
    expect(await ask(f, "2024-12-02")).toEqual({ week: "2024-12-02", complete: true, values: {} });
    // No current employees at all.
    const empty = await fixture();
    expect(await ask(empty, WEEK)).toEqual({ week: WEEK, complete: true, values: {} });
    // But a real zero is a number: everyone scheduled, nobody came.
    await empty.addEmployee();
    expect(await ask(empty, WEEK)).toEqual({ week: WEEK, complete: true, values: { attendance_pct: 0, late_count: 0 } });
  });

  it("refuses a week that is not a Monday, and any caller but kpi", async () => {
    const f = await seededWeek();
    const route = kpiRoute(testSuite(f.db));
    for (const bad of ["2026-07-07", "2026-07-12", "2026-7-6", "2026-02-30", "monday", ""]) {
      const response = await route(await signedGet("kpi", `/api/suite/kpi?week=${encodeURIComponent(bad)}`));
      expect(response.status, bad).toBe(400);
      expect(await response.json()).toEqual({ error: "bad_request" });
    }
    expect((await route(await signedGet("kpi", "/api/suite/kpi"))).status).toBe(400);
    for (const caller of ["book", "stock", "shop", "site"] as const) {
      const response = await route(await signedGet(caller, `/api/suite/kpi?week=${WEEK}`));
      expect(response.status, caller).toBe(401);
      expect(await response.text()).toBe('{"error":"unauthorized"}');
    }
    expect((await route(new Request(`https://hr.test/api/suite/kpi?week=${WEEK}`))).status).toBe(401);
  });

  it("sends the two metric keys and nothing about any person", async () => {
    const f = await seededWeek();
    const body = await ask(f, WEEK);
    expect(Object.keys(body)).toEqual(["week", "complete", "values"]);
    expect(Object.keys(body.values).sort()).toEqual(["attendance_pct", "late_count"]);
  });
});
