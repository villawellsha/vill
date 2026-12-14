"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { act } from "@/lib/action";
import { postReceipt, type PostResult } from "@/lib/stock";
import type { ActionResult } from "@/lib/utils";
import { costField, formKeyField, optionalText, qtyField } from "@/lib/zod-helpers";

const schema = z.object({
  formKey: formKeyField(),
  supplierId: z.number().int().positive().nullable(),
  refNo: optionalText("Receipt number", 60),
  note: optionalText("Note", 200),
  lines: z
    .array(z.object({ itemId: z.number().int().positive(), qty: qtyField("Quantity"), unitCost: costField("Unit cost") }))
    .min(1, "Add at least one item line before posting.")
    .max(200, "Too many lines in one receipt. Split it in two."),
});

/** The role and name on the movement come from the session cookie, never from this payload. */
export async function postReceiptAction(payload: unknown): Promise<ActionResult<PostResult>> {
  return act("any", async ({ db, actor }) => {
    const input = schema.parse(payload);
    const result = await postReceipt(db, actor, input, { formKey: input.formKey });
    revalidatePath("/", "layout");
    return { ok: true, message: `Posted as ${result.docNo}.`, data: result };
  });
}
