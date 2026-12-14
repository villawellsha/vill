"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { act, fields } from "@/lib/action";
import { countReview, type CountReview } from "@/lib/counts";
import { RuleError } from "@/lib/db-core";
import { discardCount, postCount, saveCountLine, startCount, type PostResult } from "@/lib/stock";
import type { ActionResult } from "@/lib/utils";
import { optionalQty } from "@/lib/zod-helpers";

const id = z.number().int().positive();

export async function startCountAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("any", async ({ db, actor }) => {
    const input = fields(data, ["scope"]);
    const categoryId = /^\d+$/.test(input.scope) ? Number(input.scope) : null;
    if (input.scope !== "all" && categoryId === null) throw new RuleError("Choose what to count: everything, or one category.");
    const session = await startCount(db, actor, categoryId === null ? { scope: "all" } : { scope: "category", categoryId });
    revalidatePath("/count");
    return { ok: true, message: `Count ${session.docNo} started.` };
  });
}

/** Saves one line as it is typed. Blank means "not counted". */
export async function saveCountLineAction(sessionId: number, itemId: number, actualText: string): Promise<ActionResult<{ variance: number | null }>> {
  return act("any", async ({ db }) => {
    const actual = optionalQty("Counted quantity").parse(actualText);
    const saved = await saveCountLine(db, id.parse(sessionId), id.parse(itemId), actual);
    return { ok: true, message: "Saved", data: saved };
  });
}

export async function reviewCountAction(sessionId: number): Promise<ActionResult<CountReview>> {
  return act("any", async ({ db }) => {
    const review = await countReview(db, id.parse(sessionId));
    if (!review) throw new RuleError("That count no longer exists. Go back to the count page.");
    return { ok: true, message: "", data: review };
  });
}

export async function postCountAction(sessionId: number): Promise<ActionResult<PostResult>> {
  return act("any", async ({ db, actor }) => {
    // No revalidation here: the page keeps showing the result until the person leaves it.
    const result = await postCount(db, actor, id.parse(sessionId));
    return { ok: true, message: `Posted as ${result.docNo}.`, data: result };
  });
}

export async function discardCountAction(sessionId: number): Promise<ActionResult> {
  return act("any", async ({ db, actor }) => {
    await discardCount(db, actor, id.parse(sessionId));
    return { ok: true, message: "Count discarded. Nothing was posted." };
  });
}
