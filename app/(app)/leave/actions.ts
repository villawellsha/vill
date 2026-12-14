"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fields, guarded } from "@/lib/action";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { RuleError } from "@/lib/db-core";
import { isDate } from "@/lib/dates";
import {
  approveRequest,
  cancelRequest,
  checkRequest,
  decisionNote,
  denyRequest,
  fileRequest,
  requestSchema,
  setCredits,
  type RequestCheck,
} from "@/lib/leave";
import type { ActionResult } from "@/lib/utils";

export async function fileRequestAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const input = requestSchema.parse(fields(data, ["employee_id", "leave_type_id", "date_from", "date_to", "reason"]));
    await fileRequest(await getDb(), input);
    revalidatePath("/", "layout");
    return { ok: true, message: "Leave request filed. It is pending until you approve or deny it." };
  });
}

/** Live preview for the filing form: the days and the balance, before saving. */
export async function checkRequestAction(input: { employee_id: number; leave_type_id: number; date_from: string; date_to: string }): Promise<RequestCheck | null> {
  await requireSession();
  const parsed = z
    .object({
      employee_id: z.number().int().positive(),
      leave_type_id: z.number().int().positive(),
      date_from: z.string().refine(isDate),
      date_to: z.string().refine(isDate),
    })
    .safeParse(input);
  if (!parsed.success) return null;
  try {
    return await checkRequest(await getDb(), parsed.data);
  } catch (error) {
    if (error instanceof RuleError) return { days: 0, byYear: [], problems: [error.message], notes: [] };
    throw error;
  }
}

export async function approveAction(id: number, _p: ActionResult, _d: FormData): Promise<ActionResult> {
  void _d;
  return guarded(async () => {
    await approveRequest(await getDb(), id);
    revalidatePath("/", "layout");
    return { ok: true, message: "Approved. The days are deducted from the balance." };
  });
}

export async function denyAction(id: number, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await denyRequest(await getDb(), id, decisionNote.parse(fields(data, ["note"]).note));
    revalidatePath("/", "layout");
    return { ok: true, message: "Denied. The balance is unchanged." };
  });
}

export async function cancelAction(id: number, _p: ActionResult, _d: FormData): Promise<ActionResult> {
  void _d;
  return guarded(async () => {
    await cancelRequest(await getDb(), id);
    revalidatePath("/", "layout");
    return { ok: true, message: "Cancelled. The days are back in the balance." };
  });
}

export async function setCreditsAction(employeeId: number, leaveTypeId: number, year: number, _p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const reset = data.get("reset") === "1";
    const credits = reset ? null : z.coerce.number({ message: "Enter a whole number of days." }).int("Enter a whole number of days.").min(0).max(366).parse(fields(data, ["credits"]).credits);
    await setCredits(await getDb(), employeeId, leaveTypeId, year, credits);
    revalidatePath("/", "layout");
    return { ok: true, message: reset ? "Back to the default credits." : "Credits updated." };
  });
}
