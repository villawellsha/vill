"use server";

import { revalidatePath } from "next/cache";
import { fields, guarded } from "@/lib/action";
import { getDb } from "@/lib/db";
import {
  addHoliday,
  deleteDepartment,
  deleteHoliday,
  deleteLeaveType,
  deletePosition,
  deleteSchedule,
  generalSchema,
  holidaySchema,
  leaveTypeSchema,
  nameSchema,
  saveDepartment,
  saveGeneral,
  saveLeaveType,
  savePosition,
  saveSchedule,
  scheduleSchema,
} from "@/lib/settings";
import type { ActionResult } from "@/lib/utils";

const done = (message: string): ActionResult => {
  revalidatePath("/", "layout");
  return { ok: true, message };
};

export async function saveGeneralAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await saveGeneral(await getDb(), generalSchema.parse(fields(data, ["company_name", "late_grace_mins"])));
    return done("Settings updated.");
  });
}

type Kind = "department" | "position";

export async function saveNamedAction(kind: Kind, id: number | null, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const { name } = nameSchema.parse(fields(data, ["name"]));
    if (kind === "department") await saveDepartment(await getDb(), id, name);
    else await savePosition(await getDb(), id, name);
    return done(id === null ? `Added "${name}".` : `Renamed to "${name}".`);
  });
}

export async function deleteNamedAction(kind: Kind, id: number, _p: ActionResult, _d: FormData): Promise<ActionResult> {
  void _d;
  return guarded(async () => {
    if (kind === "department") await deleteDepartment(await getDb(), id);
    else await deletePosition(await getDb(), id);
    return done("Deleted.");
  });
}

export async function saveScheduleAction(id: number | null, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const input = scheduleSchema.parse({
      ...fields(data, ["name", "time_in", "time_out"]),
      work_days: data.getAll("work_days").map(Number),
      is_default: data.get("is_default") === "on",
    });
    await saveSchedule(await getDb(), id, input);
    return done(id === null ? "Schedule added." : "Schedule updated. Past attendance records keep the minutes they were saved with.");
  });
}

export async function deleteScheduleAction(id: number, _p: ActionResult, _d: FormData): Promise<ActionResult> {
  void _d;
  return guarded(async () => {
    await deleteSchedule(await getDb(), id);
    return done("Schedule deleted.");
  });
}

export async function saveLeaveTypeAction(id: number | null, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const input = leaveTypeSchema.parse({
      ...fields(data, ["name", "annual_credits"]),
      paid: data.get("paid") === "on",
      active: id === null ? true : data.get("active") === "on",
    });
    await saveLeaveType(await getDb(), id, input);
    return done(id === null ? "Leave type added." : "Leave type updated.");
  });
}

export async function deleteLeaveTypeAction(id: number, _p: ActionResult, _d: FormData): Promise<ActionResult> {
  void _d;
  return guarded(async () => {
    await deleteLeaveType(await getDb(), id);
    return done("Leave type deleted.");
  });
}

export async function addHolidayAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await addHoliday(await getDb(), holidaySchema.parse(fields(data, ["date", "name"])));
    return done("Holiday added.");
  });
}

export async function deleteHolidayAction(id: number, _p: ActionResult, _d: FormData): Promise<ActionResult> {
  void _d;
  return guarded(async () => {
    await deleteHoliday(await getDb(), id);
    return done("Holiday deleted.");
  });
}
