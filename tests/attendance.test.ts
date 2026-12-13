import { beforeEach, describe, expect, it } from "vitest";
import { computeLateUndertime, dayStatus, saveAttendance, statusGrid } from "@/lib/attendance";
import { get, run, setSetting } from "@/lib/db-core";
import { addHoliday, fixture, TODAY, type Fixture } from "./helpers";

const calc = (timeIn: string, timeOut: string | null, graceMins = 0, workDay = true) =>
  computeLateUndertime({ timeIn, timeOut, scheduleIn: "09:00", scheduleOut: "18:00", graceMins, workDay });

describe("1. late and undertime", () => {
  it("matches the examples on a 9:00 to 18:00 schedule", () => {
    expect(calc("09:17", "18:00").late_mins).toBe(17);
    expect(calc("09:00", "17:30").undertime_mins).toBe(30);
    expect(calc("08:50", "18:20")).toEqual({ late_mins: 0, undertime_mins: 0 });
  });
  it("applies the grace period", () => {
    expect(calc("09:10", "18:00", 10).late_mins).toBe(0);
    expect(calc("09:11", "18:00", 10).late_mins).toBe(11);
  });
  it("leaves undertime empty, not zero, when there is no time-out", () => {
    expect(calc("09:05", null)).toEqual({ late_mins: 5, undertime_mins: null });
  });
  it("records rest-day or holiday work with zero late and undertime", () => {
    expect(calc("10:30", "15:00", 0, false)).toEqual({ late_mins: 0, undertime_mins: 0 });
  });
});

describe("2. day status, first match wins", () => {
  const base = { date: "2026-07-08", today: TODAY, dateHired: "2026-01-05", dateSeparated: null as string | null, hasTimeIn: false, approvedLeave: false, isHoliday: false, isScheduledDay: true };
  it("row 1: not employed before hire or after separation", () => {
    expect(dayStatus({ ...base, date: "2026-01-02", hasTimeIn: true })).toBe("not_employed");
    expect(dayStatus({ ...base, dateSeparated: "2026-07-07" })).toBe("not_employed");
  });
  it("row 2: present when a time-in exists, even over approved leave", () => {
    expect(dayStatus({ ...base, hasTimeIn: true })).toBe("present");
    expect(dayStatus({ ...base, hasTimeIn: true, approvedLeave: true })).toBe("present");
    expect(dayStatus({ ...base, hasTimeIn: true, isHoliday: true })).toBe("present");
  });
  it("row 3: on leave only on a scheduled work day that is not a holiday", () => {
    expect(dayStatus({ ...base, approvedLeave: true })).toBe("on_leave");
    expect(dayStatus({ ...base, approvedLeave: true, isHoliday: true })).toBe("holiday");
    expect(dayStatus({ ...base, approvedLeave: true, isScheduledDay: false })).toBe("rest_day");
  });
  it("row 4: holiday beats absent", () => {
    expect(dayStatus({ ...base, isHoliday: true })).toBe("holiday");
  });
  it("row 5: rest day", () => {
    expect(dayStatus({ ...base, isScheduledDay: false })).toBe("rest_day");
  });
  it("row 6: future dates are blank", () => {
    expect(dayStatus({ ...base, date: "2026-07-16" })).toBe("future");
  });
  it("row 7: today with no record", () => {
    expect(dayStatus({ ...base, date: TODAY })).toBe("no_record");
  });
  it("row 8: otherwise absent", () => {
    expect(dayStatus(base)).toBe("absent");
  });
});

describe("saving attendance", () => {
  let f: Fixture;
  beforeEach(() => {
    f = fixture();
  });

  it("stores late and undertime from the employee's schedule and the grace setting", () => {
    const id = f.addEmployee({ schedule: f.early });
    saveAttendance(f.db, { employee_id: id, date: "2026-07-08", time_in: "07:20", time_out: "15:30", note: null }, { today: TODAY });
    expect(get(f.db, "SELECT late_mins, undertime_mins, source FROM attendance WHERE employee_id = ?", id)).toEqual({ late_mins: 20, undertime_mins: 30, source: "manual" });
    setSetting(f.db, "late_grace_mins", "30");
    saveAttendance(f.db, { employee_id: id, date: "2026-07-08", time_in: "07:20", time_out: null, note: null }, { today: TODAY });
    expect(get(f.db, "SELECT late_mins, undertime_mins FROM attendance WHERE employee_id = ?", id)).toEqual({ late_mins: 0, undertime_mins: null });
    expect(get<{ n: number }>(f.db, "SELECT COUNT(*) n FROM attendance")?.n).toBe(1);
  });

  it("keeps past records when the schedule changes later", () => {
    const id = f.addEmployee();
    saveAttendance(f.db, { employee_id: id, date: "2026-07-08", time_in: "09:15", time_out: "18:00", note: null }, { today: TODAY });
    run(f.db, "UPDATE schedules SET time_in = '10:00' WHERE id = ?", f.regular);
    expect(get<{ late_mins: number }>(f.db, "SELECT late_mins FROM attendance WHERE employee_id = ?", id)?.late_mins).toBe(15);
  });

  it("rejects a time-out that is not later than the time-in, future dates, and a time-out alone", () => {
    const id = f.addEmployee();
    const save = (date: string, time_in: string | null, time_out: string | null) =>
      saveAttendance(f.db, { employee_id: id, date, time_in, time_out, note: null }, { today: TODAY });
    expect(() => save("2026-07-08", "09:00", "09:00")).toThrow(/later than/);
    expect(() => save("2026-07-16", "09:00", "18:00")).toThrow(/future/);
    expect(() => save("2026-07-08", null, "18:00")).toThrow(/time-in/);
  });

  it("zeroes late and undertime on a rest day and on a holiday", () => {
    const id = f.addEmployee();
    addHoliday(f.db, "2026-07-09");
    for (const date of ["2026-07-11", "2026-07-09"]) {
      saveAttendance(f.db, { employee_id: id, date, time_in: "11:00", time_out: "14:00", note: null }, { today: TODAY });
      expect(get(f.db, "SELECT late_mins, undertime_mins FROM attendance WHERE employee_id = ? AND date = ?", id, date)).toEqual({ late_mins: 0, undertime_mins: 0 });
    }
  });

  it("9. rejects new attendance for a resigned employee after separation", () => {
    const id = f.addEmployee({ separated: "2026-07-07" });
    const save = (date: string) => saveAttendance(f.db, { employee_id: id, date, time_in: "09:00", time_out: "18:00", note: null }, { today: TODAY });
    expect(() => save("2026-07-08")).toThrow(/separat/i);
    expect(() => save("2026-07-07")).not.toThrow();
    expect(() => saveAttendance(f.db, { employee_id: f.addEmployee({ hired: "2026-07-10" }), date: "2026-07-08", time_in: "09:00", time_out: null, note: null }, { today: TODAY })).toThrow(/hired/);
  });

  it("builds the grid with flags, leave and holidays", () => {
    const id = f.addEmployee();
    addHoliday(f.db, "2026-07-09", "Test Day");
    saveAttendance(f.db, { employee_id: id, date: "2026-07-06", time_in: "09:17", time_out: null, note: null }, { today: TODAY });
    run(f.db, "INSERT INTO leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, status, filed_at) VALUES (?, ?, '2026-07-07', '2026-07-12', 3, 'x', 'approved', 'now')", id, f.vacation);
    const grid = statusGrid(f.db, { from: "2026-07-06", to: "2026-07-16", today: TODAY }).get(id)!;
    expect(grid.get("2026-07-06")).toMatchObject({ status: "present", late_mins: 17, incomplete: true });
    expect(grid.get("2026-07-07")).toMatchObject({ status: "on_leave", leaveType: "Vacation Leave", leavePaid: true });
    expect(grid.get("2026-07-09")).toMatchObject({ status: "holiday", holidayName: "Test Day" });
    expect(grid.get("2026-07-11")?.status).toBe("rest_day");
    expect(grid.get("2026-07-13")?.status).toBe("absent");
    expect(grid.get("2026-07-15")?.status).toBe("no_record");
    expect(grid.get("2026-07-16")?.status).toBe("future");
  });
});
