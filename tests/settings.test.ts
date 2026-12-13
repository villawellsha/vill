import { beforeEach, describe, expect, it } from "vitest";
import { listSchedules } from "@/lib/attendance";
import { get } from "@/lib/db-core";
import { approveRequest, fileRequest } from "@/lib/leave";
import { addHoliday, deleteDepartment, deleteLeaveType, deletePosition, deleteSchedule, saveDepartment, saveLeaveType, saveSchedule, scheduleSchema } from "@/lib/settings";
import { fixture, type Fixture } from "./helpers";

describe("settings", () => {
  let f: Fixture;
  beforeEach(() => {
    f = fixture();
    f.addEmployee();
  });

  it("will not delete anything in use, and says what is using it", () => {
    expect(() => deleteDepartment(f.db, 1)).toThrow(/used by 1 employee/);
    expect(() => deletePosition(f.db, 1)).toThrow(/used by 1 employee/);
    expect(() => deleteSchedule(f.db, f.regular)).toThrow(/used by 1 employee/);
    approveRequest(f.db, fileRequest(f.db, { employee_id: 1, leave_type_id: f.vacation, date_from: "2026-07-20", date_to: "2026-07-20", reason: "x" }));
    expect(() => deleteLeaveType(f.db, f.vacation)).toThrow(/used by 1 leave request/);
    expect(() => deleteLeaveType(f.db, f.sick)).not.toThrow();
  });

  it("deletes unused items and rejects duplicate names", () => {
    saveDepartment(f.db, null, "Finance");
    expect(() => saveDepartment(f.db, null, "finance")).toThrow(/already/);
    deleteDepartment(f.db, 2);
    expect(get(f.db, "SELECT id FROM departments WHERE id = 2")).toBeUndefined();
    expect(() => addHoliday(f.db, { date: "2026-12-25", name: "Christmas Day" })).not.toThrow();
    expect(() => addHoliday(f.db, { date: "2026-12-25", name: "Again" })).toThrow(/already a holiday/);
    saveLeaveType(f.db, null, { name: "Emergency Leave", annual_credits: 3, paid: true, active: true });
    expect(() => saveLeaveType(f.db, null, { name: "Emergency Leave", annual_credits: null, paid: true, active: true })).toThrow(/already/);
  });

  it("keeps exactly one default schedule and refuses schedules that cross midnight", () => {
    expect(scheduleSchema.safeParse({ name: "Night", time_in: "22:00", time_out: "06:00", work_days: [1], is_default: false }).success).toBe(false);
    expect(scheduleSchema.safeParse({ name: "None", time_in: "08:00", time_out: "17:00", work_days: [], is_default: false }).success).toBe(false);
    saveSchedule(f.db, null, { name: "Mid", time_in: "10:00", time_out: "19:00", work_days: [1, 2, 3], is_default: true });
    expect(listSchedules(f.db).filter((s) => s.is_default).map((s) => s.name)).toEqual(["Mid"]);
    const mid = listSchedules(f.db).find((s) => s.name === "Mid")!;
    expect(() => saveSchedule(f.db, mid.id, { name: "Mid", time_in: "10:00", time_out: "19:00", work_days: [1], is_default: false })).toThrow(/default/);
    expect(() => deleteSchedule(f.db, mid.id)).toThrow(/default/);
    expect(() => deleteSchedule(f.db, f.early)).not.toThrow();
  });
});
