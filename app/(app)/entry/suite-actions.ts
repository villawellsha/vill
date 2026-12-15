"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ownerAction } from "@/lib/action";
import { getDb } from "@/lib/db";
import { fetchNow, takeAutomatic } from "@/lib/pull";
import { suite } from "@/lib/suite-app";
import type { ActionResult } from "@/lib/utils";

// SPEC-07 section 6.4, the entry page's two suite buttons. Owner only, checked
// here as well as by middleware and the page.

const week = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a week.");
const metricKey = z.string().regex(/^[a-z0-9_]{1,40}$/, "Unknown metric.");

/** "Fetch now": pulls one past week again from every linked system. Typed and imported values are never overwritten. */
export async function fetchNowAction(weekStart: string): Promise<ActionResult> {
  return ownerAction(async () => {
    const result = await fetchNow(await getDb(), suite, week.parse(weekStart));
    revalidatePath("/", "layout");
    return result;
  });
}

/** "Use automatic": replaces one typed value with the automatic figure shown beside it. */
export async function takeAutomaticAction(weekStart: string, key: string): Promise<ActionResult & { value?: number }> {
  return ownerAction(async () => {
    const value = await takeAutomatic(await getDb(), week.parse(weekStart), metricKey.parse(key));
    revalidatePath("/", "layout");
    return { ok: true, message: "The automatic figure is now the week's value.", value };
  });
}
