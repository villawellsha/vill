"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { guarded } from "@/lib/action";
import { getDb } from "@/lib/db";
import { applyOrderAction, isOrderAction, saveAdminNotes } from "@/lib/orders";
import { suite } from "@/lib/suite-app";
import { STATUS_LABEL } from "@/lib/types";
import type { ActionResult } from "@/lib/utils";

const actionSchema = z.object({
  orderId: z.coerce.number().int().positive(),
  action: z.string().refine(isOrderAction, "That is not something an order can do."),
});

export async function changeOrderStatus(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const input = actionSchema.parse({ orderId: data.get("orderId"), action: data.get("action") });
    if (!isOrderAction(input.action)) return { ok: false, message: "That is not something an order can do." };
    const status = await applyOrderAction(await getDb(), input.orderId, input.action);
    revalidatePath("/admin", "layout");
    // A cancellation of linked items is queued for inventory; send it after the response.
    if (status === "cancelled") suite.drainLater();
    return { ok: true, message: status === "cancelled" ? "Order cancelled and its stock returned." : `Order is now ${STATUS_LABEL[status].toLowerCase()}.` };
  }, "orders");
}

const notesSchema = z.object({ orderId: z.coerce.number().int().positive(), notes: z.string().max(2000, "Notes are too long (2,000 characters at most).") });

export async function saveOrderNotes(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const input = notesSchema.parse({ orderId: data.get("orderId"), notes: data.get("notes") ?? "" });
    await saveAdminNotes(await getDb(), input.orderId, input.notes);
    revalidatePath("/admin", "layout");
    return { ok: true, message: "Notes saved. The status was not changed." };
  }, "orders");
}
