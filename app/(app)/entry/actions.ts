"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ownerAction, type Failure } from "@/lib/action";
import { getDb } from "@/lib/db";
import { NOTE_MAX, saveWeek } from "@/lib/entries";
import { commitImport, previewImport, type ImportPreview } from "@/lib/import";
import { weekOfInstant } from "@/lib/kpi/weeks";
import type { ActionResult } from "@/lib/utils";

const weekSchema = z.object({
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a week."),
  note: z.string().max(NOTE_MAX + 50, "The note is too long."),
  values: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/, "Unknown metric."), z.string().max(40, "A value is too long.")),
});

/** Saves the whole week (every field named "v:<metric key>", plus the note) in one transaction. */
export async function saveWeekAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return ownerAction(async () => {
    const values: Record<string, string> = {};
    for (const [name, value] of data.entries()) {
      if (name.startsWith("v:") && typeof value === "string") values[name.slice(2)] = value;
    }
    const input = weekSchema.parse({ week: data.get("week") ?? "", note: data.get("note") ?? "", values });
    const result = await saveWeek(await getDb(), input, weekOfInstant());
    revalidatePath("/", "layout");
    const parts: string[] = [];
    if (result.saved > 0) parts.push(`${result.saved} value${result.saved === 1 ? "" : "s"} saved`);
    if (result.removed > 0) parts.push(`${result.removed} cleared`);
    return { ok: true, message: parts.length > 0 ? `${parts.join(", ")}. The dashboard is up to date.` : "No values changed." };
  });
}

const csvText = z.string().min(1, "The file is empty.").max(1_500_000, "The file is too large (limit about 1.5 MB).");

export type ImportResult = { ok: true; message: string; preview: ImportPreview } | Failure;

export async function previewImportAction(text: string): Promise<ImportResult> {
  return ownerAction(async () => {
    const preview = await previewImport(await getDb(), csvText.parse(text), weekOfInstant());
    return { ok: true as const, message: "", preview };
  });
}

export async function commitImportAction(text: string): Promise<ImportResult> {
  return ownerAction(async () => {
    const preview = await commitImport(await getDb(), csvText.parse(text), weekOfInstant());
    revalidatePath("/", "layout");
    return { ok: true as const, message: "", preview };
  });
}
