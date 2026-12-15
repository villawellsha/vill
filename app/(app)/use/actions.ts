"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { act, fields } from "@/lib/action";
import { dismissPrompt } from "@/lib/bookings";
import { postUse, type PostResult } from "@/lib/stock";
import type { ActionResult } from "@/lib/utils";
import { formKeyField, optionalText, qtyField } from "@/lib/zod-helpers";

const schema = z.object({
  formKey: formKeyField(),
  purpose: z.string().max(20),
  purposeText: optionalText("What it was used for", 120),
  refNo: optionalText("Booking code or reference", 60),
  note: optionalText("Note", 200),
  lines: z
    .array(z.object({ itemId: z.number().int().positive(), qty: qtyField("Quantity") }))
    .min(1, "Add at least one item line before posting.")
    .max(200, "Too many lines in one posting. Split it in two."),
});

/** The role and name on the movement come from the session cookie, never from this payload. */
export async function postUseAction(payload: unknown): Promise<ActionResult<PostResult>> {
  return act("any", async ({ db, actor }) => {
    const input = schema.parse(payload);
    const result = await postUse(db, actor, input, { formKey: input.formKey });
    revalidatePath("/", "layout");
    return { ok: true, message: `Posted as ${result.docNo}.`, data: result };
  });
}

/** Dismisses a finished-booking reminder (SPEC-07 6.2). Anyone signed in. */
export async function dismissPromptAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("any", async ({ db, actor }) => {
    const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/, "That reminder no longer exists.").parse(fields(data, ["code"]).code);
    await dismissPrompt(db, actor, code);
    revalidatePath("/", "layout");
    return { ok: true, message: "Dismissed." };
  });
}
