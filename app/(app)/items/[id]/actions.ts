"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { act, fields } from "@/lib/action";
import { RuleError } from "@/lib/db-core";
import { formatPeso, withUnit } from "@/lib/qty";
import { postAdjustment, postCostCorrection } from "@/lib/stock";
import type { ActionResult } from "@/lib/utils";
import { costField, formKeyField, idField, optionalText, qtyField, requiredText } from "@/lib/zod-helpers";

const adjustSchema = z.object({
  formKey: formKeyField(),
  itemId: idField("an item"),
  direction: z.enum(["remove", "add"], { message: "Choose whether to remove or add." }),
  qty: qtyField("Quantity"),
  reason: z.string().max(30),
  reasonText: optionalText("What happened", 120),
  note: optionalText("Note", 200),
});

export async function adjustAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const input = adjustSchema.parse(fields(data, ["formKey", "itemId", "direction", "qty", "reason", "reasonText", "note"]));
    if (input.qty === 0) throw new RuleError("The adjustment is zero: enter the quantity to add or remove.");
    const result = await postAdjustment(
      db, actor,
      { itemId: input.itemId, qtyDelta: input.direction === "remove" ? -input.qty : input.qty, reason: input.reason, reasonText: input.reasonText, note: input.note },
      { formKey: input.formKey },
    );
    revalidatePath(`/items/${input.itemId}`);
    const line = result.lines[0];
    return { ok: true, message: `Posted as ${result.docNo}. ${line.name} is now ${withUnit(line.newQty, line.unit)} on hand.` };
  });
}

const costSchema = z.object({
  formKey: formKeyField(),
  itemId: idField("an item"),
  newCost: costField("New average cost"),
  reason: requiredText("Reason", 120),
});

export async function correctCostAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("full-owner", async ({ db, actor }) => {
    const input = costSchema.parse(fields(data, ["formKey", "itemId", "newCost", "reason"]));
    const result = await postCostCorrection(db, actor, { itemId: input.itemId, newCost: input.newCost, reason: input.reason }, { formKey: input.formKey });
    revalidatePath(`/items/${input.itemId}`);
    return { ok: true, message: `Posted as ${result.docNo}. The average cost is now ${formatPeso(input.newCost)}; the quantity did not change.` };
  });
}
