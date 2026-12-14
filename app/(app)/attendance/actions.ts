"use server";

import { revalidatePath } from "next/cache";
import { fields, guarded } from "@/lib/action";
import { requireSession } from "@/lib/auth";
import { attendanceSchema, saveAttendance } from "@/lib/attendance";
import { manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { DbError, RuleError } from "@/lib/db-core";
import { commitImport, previewImport, type ImportPreview } from "@/lib/import";
import type { ActionResult } from "@/lib/utils";
import { z } from "zod";

export async function saveAttendanceAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const input = attendanceSchema.parse(fields(data, ["employee_id", "date", "time_in", "time_out", "note"]));
    const result = await saveAttendance(await getDb(), input, { today: manilaToday() });
    revalidatePath("/", "layout");
    return { ok: true, message: result.removed ? "Record cleared." : "Saved." };
  });
}

const csvText = z.string().min(1, "The file is empty.").max(4_500_000, "The file is too large (limit about 4 MB).");

export type PreviewResult = { ok: true; preview: Omit<ImportPreview, "rows"> } | { ok: false; message: string };

export async function previewImportAction(text: string): Promise<PreviewResult> {
  await requireSession();
  try {
    const { rows: _rows, ...preview } = await previewImport(await getDb(), csvText.parse(text), manilaToday());
    void _rows;
    return { ok: true, preview };
  } catch (error) {
    return { ok: false, message: readable(error) };
  }
}

export async function commitImportAction(text: string): Promise<PreviewResult> {
  await requireSession();
  try {
    const preview = await commitImport(await getDb(), csvText.parse(text), manilaToday());
    revalidatePath("/", "layout");
    return { ok: true, preview };
  } catch (error) {
    return { ok: false, message: readable(error) };
  }
}

function readable(error: unknown): string {
  if (error instanceof RuleError) return error.message;
  if (error instanceof z.ZodError) return error.issues[0].message;
  console.error(`Attendance import failed: ${error instanceof DbError ? error.message : error instanceof Error ? error.name : "unknown error"}`);
  return "The file could not be read. Nothing was saved.";
}
