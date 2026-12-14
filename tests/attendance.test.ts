import { beforeEach, describe, expect, it } from "vitest";
import { computeLateUndertime, dayStatus, saveAttendance, statusGrid } from "@/lib/attendance";
import { get, run, setSetting } from "@/lib/db-core";
import { addHoliday, fixture, TODAY, type Fixture } from "./helpers";

const calc = (timeIn: string, timeOut: string | null, graceMins = 0, workDay = true) =>
  computeLateUndertime({ timeIn, timeOut, scheduleIn: "09:00", scheduleOut: "18:00", graceMins, workDay });

describe("1. late and undertime", () => {
  it("matches the examples on a 9:00 to 18:00 schedule", async () => {
    expect(calc("09:17", "18:00").late_mins).toBe(17);
    expect(calc("09:00", "17:30").undertime_mins).toBe(30);
    expect(calc("08:50", "18:20")).toEqual({ late_mins: 0, undertime_mins: 0 });
  });
  it("applies the grace period", async () => {
    expect(calc("09:10", "18:00", 10).late_mins).toBe(0);
    expect(calc("09:11", "18:00", 10).late_mins).toBe(11);
  });
  it("leaves undertime empty, not zero, when there is no time-out", async () => {
    expect(calc("09:05", null)).toEqual({ late_mins: 5, undertime_mins: null });
  });
  it("records rest-day or holiday work with zero late and undertime", async () => {
    expect(calc("10:30", "15:00", 0, false)).toEqual({ late_mins: 0, undertime_mins: 0 });
  });
});

describe("2. day status, first match wins", () => {
  const base = { date: "2026-07-08", today: TODAY, dateHired: "2026-01-05", dateSeparated: null as string | null, hasTimeIn: false, approvedLeave: false, isHoliday: false, isScheduledDay: true };
  it("row 1: not employed before hire or after separation", async () => {
    expect(dayStatus({ ...base, date: "2026-01-02", hasTimeIn: true })).toBe("not_employed");
    expect(dayStatus({ ...base, dateSeparated: "2026-07-07" })).toBe("not_employed");
  });
  it("row 2: present when a time-in exists, even over approved leave", async () => {
    expect(dayStatus({ ...base, hasTimeIn: true })).toBe("present");
    expect(dayStatus({ ...base, hasTimeIn: true, approvedLeave: true })).toBe("present");
    expect(dayStatus({ ...base, hasTimeIn: true, isHoliday: true })).toBe("present");
  });
  it("row 3: on leave only on a scheduled work day that is not a holiday", async () => {
    expect(dayStatus({ ...base, approvedLeave: true })).toBe("on_leave");
    expect(dayStatus({ ...base, approvedLeave: true, isHoliday: true })).toBe("holiday");
    expect(dayStatus({ ...base, approvedLeave: true, isScheduledDay: false })).toBe("rest_day");
  });
  it("row 4: holiday beats absent", async () => {
    expect(dayStatus({ ...base, isHoliday: true })).toBe("holiday");
  });
  it("row 5: rest day", async () => {
    expect(dayStatus({ ...base, isScheduledDay: false })).toBe("rest_day");
  });
  it("row 6: future dates are blank", async () => {
    expect(dayStatus({ ...base, date: "2026-07-16" })).toBe("future");
  });
  it("row 7: today with no record", async () => {
    expect(dayStatus({ ...base, date: TODAY })).toBe("no_record");
  });
  it("row 8: otherwise absent", async () => {
    expect(dayStatus(base)).toBe("absent");
  });
});

describe("saving attendance", () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await fixture();
  });

  it("stores late and undertime from the employee's schedule and the grace setting", async () => {
    const id = await f.addEmployee({ schedule: f.early });
    await saveAttendance(f.db, { employee_id: id, date: "2026-07-08", time_in: "07:20", time_out: "15:30", note: null }, { today: TODAY });
    expect(await get(f.db, "SELECT late_mins, undertime_mins, source FROM attendance WHERE employee_id = $1", id)).toEqual({ late_mins: 20, undertime_mins: 30, source: "manual" });
    await setSetting(f.db, "late_grace_mins", "30");
    await saveAttendance(f.db, { employee_id: id, date: "2026-07-08", time_in: "07:20", time_out: null, note: null }, { today: TODAY });
    expect(await get(f.db, "SELECT late_mins, undertime_mins FROM attendance WHERE employee_id = $1", id)).toEqual({ late_mins: 0, undertime_mins: null });
    expect((await get<{ n: number }>(f.db, "SELECT COUNT(*)::int n FROM attendance"))?.n).toBe(1);
  });

  it("keeps past records when the schedule changes later", async () => {
    const id = await f.addEmployee();
    await saveAttendance(f.db, { employee_id: id, date: "2026-07-08", time_in: "09:15", time_out: "18:00", note: null }, { today: TODAY });
    await run(f.db, "UPDATE schedules SET time_in = '10:00' WHERE id = $1", f.regular);
    expect((await get<{ late_mins: number }>(f.db, "SELECT late_mins FROM attendance WHERE employee_id = $1", id))?.late_mins).toBe(15);
  });

  it("rejects a time-out that is not later than the time-in, future dates, and a time-out alone", async () => {
    const id = await f.addEmployee();
    const save = (date: string, time_in: string | null, time_out: string | null) =>
      saveAttendance(f.db, { employee_id: id, date, time_in, time_out, note: null }, { today: TODAY });
    await expect(save("2026-07-08", "09:00", "09:00")).rejects.toThrow(/later than/);
    await expect(save("2026-07-16", "09:00", "18:00")).rejects.toThrow(/future/);
    await expect(save("2026-07-08", null, "18:00")).rejects.toThrow(/time-in/);
  });

  it("zeroes late and undertime on a rest day and on a holiday", async () => {
    const id = await f.addEmployee();
    await addHoliday(f.db, "2026-07-09");
    for (const date of ["2026-07-11", "2026-07-09"]) {
      await saveAttendance(f.db, { employee_id: id, date, time_in: "11:00", time_out: "14:00", note: null }, { today: TODAY });
      expect(await get(f.db, "SELECT late_mins, undertime_mins FROM attendance WHERE employee_id = $1 AND date = $2", id, date)).toEqual({ late_mins: 0, undertime_mins: 0 });
    }
  });

  it("9. rejects new attendance for a resigned employee after separation", async () => {
    const id = await f.addEmployee({ separated: "2026-07-07" });
    const save = (date: string) => saveAttendance(f.db, { employee_id: id, date, time_in: "09:00", time_out: "18:00", note: null }, { today: TODAY });
    await expect(save("2026-07-08")).rejects.toThrow(/separat/i);
    await expect(save("2026-07-07")).resolves.not.toThrow();
    await expect(saveAttendance(f.db, { employee_id: await f.addEmployee({ hired: "2026-07-10" }), date: "2026-07-08", time_in: "09:00", time_out: null, note: null }, { today: TODAY })).rejects.toThrow(/hired/);
  });

  it("builds the grid with flags, leave and holidays", async () => {
    const id = await f.addEmployee();
    await addHoliday(f.db, "2026-07-09", "Test Day");
    await saveAttendance(f.db, { employee_id: id, date: "2026-07-06", time_in: "09:17", time_out: null, note: null }, { today: TODAY });
    await run(f.db, "INSERT INTO leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, status, filed_at) VALUES ($1, $2, '2026-07-07', '2026-07-12', 3, 'x', 'approved', 'now')", id, f.vacation);
    const grid = (await statusGrid(f.db, { from: "2026-07-06", to: "2026-07-16", today: TODAY })).get(id)!;
    expect(grid.get("2026-07-06")).toMatchObject({ status: "present", late_mins: 17, incomplete: true });
    expect(grid.get("2026-07-07")).toMatchObject({ status: "on_leave", leaveType: "Vacation Leave", leavePaid: true });
    expect(grid.get("2026-07-09")).toMatchObject({ status: "holiday", holidayName: "Test Day" });
    expect(grid.get("2026-07-11")?.status).toBe("rest_day");
    expect(grid.get("2026-07-13")?.status).toBe("absent");
    expect(grid.get("2026-07-15")?.status).toBe("no_record");
    expect(grid.get("2026-07-16")?.status).toBe("future");
  });
});
