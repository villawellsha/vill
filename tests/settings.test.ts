import { beforeEach, describe, expect, it } from "vitest";
import { listSchedules } from "@/lib/attendance";
import { get } from "@/lib/db-core";
import { approveRequest, fileRequest } from "@/lib/leave";
import { addHoliday, deleteDepartment, deleteLeaveType, deletePosition, deleteSchedule, saveDepartment, saveLeaveType, saveSchedule, scheduleSchema } from "@/lib/settings";
import { fixture, type Fixture } from "./helpers";

describe("settings", () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await fixture();
    await f.addEmployee();
  });

  it("will not delete anything in use, and says what is using it", async () => {
    await expect(deleteDepartment(f.db, 1)).rejects.toThrow(/used by 1 employee/);
    await expect(deletePosition(f.db, 1)).rejects.toThrow(/used by 1 employee/);
    await expect(deleteSchedule(f.db, f.regular)).rejects.toThrow(/used by 1 employee/);
    await approveRequest(f.db, (await fileRequest(f.db, { employee_id: 1, leave_type_id: f.vacation, date_from: "2026-07-20", date_to: "2026-07-20", reason: "x" })));
    await expect(deleteLeaveType(f.db, f.vacation)).rejects.toThrow(/used by 1 leave request/);
    await expect(deleteLeaveType(f.db, f.sick)).resolves.not.toThrow();
  });

  it("deletes unused items and rejects duplicate names", async () => {
    await saveDepartment(f.db, null, "Finance");
    await expect(saveDepartment(f.db, null, "finance")).rejects.toThrow(/already/);
    await deleteDepartment(f.db, 2);
    expect(await get(f.db, "SELECT id FROM departments WHERE id = 2")).toBeUndefined();
    await expect(addHoliday(f.db, { date: "2026-12-25", name: "Christmas Day" })).resolves.not.toThrow();
    await expect(addHoliday(f.db, { date: "2026-12-25", name: "Again" })).rejects.toThrow(/already a holiday/);
    await saveLeaveType(f.db, null, { name: "Emergency Leave", annual_credits: 3, paid: true, active: true });
    await expect(saveLeaveType(f.db, null, { name: "Emergency Leave", annual_credits: null, paid: true, active: true })).rejects.toThrow(/already/);
  });

  it("keeps exactly one default schedule and refuses schedules that cross midnight", async () => {
    expect(scheduleSchema.safeParse({ name: "Night", time_in: "22:00", time_out: "06:00", work_days: [1], is_default: false }).success).toBe(false);
    expect(scheduleSchema.safeParse({ name: "None", time_in: "08:00", time_out: "17:00", work_days: [], is_default: false }).success).toBe(false);
    await saveSchedule(f.db, null, { name: "Mid", time_in: "10:00", time_out: "19:00", work_days: [1, 2, 3], is_default: true });
    expect((await listSchedules(f.db)).filter((s) => s.is_default).map((s) => s.name)).toEqual(["Mid"]);
    const mid = (await listSchedules(f.db)).find((s) => s.name === "Mid")!;
    await expect(saveSchedule(f.db, mid.id, { name: "Mid", time_in: "10:00", time_out: "19:00", work_days: [1], is_default: false })).rejects.toThrow(/default/);
    await expect(deleteSchedule(f.db, mid.id)).rejects.toThrow(/default/);
    await expect(deleteSchedule(f.db, f.early)).resolves.not.toThrow();
  });
});
