"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { act, fields } from "@/lib/action";
import { dismissShortfall, reconcile } from "@/lib/shop";
import { suiteRuntime } from "@/lib/suite-link";
import type { ActionResult } from "@/lib/utils";
import { idField } from "@/lib/zod-helpers";

const schema = z.object({ itemId: idField("an item"), side: z.enum(["inventory", "shop"], { message: "Choose which number is right." }) });

/** "Inventory is right" / "Shop is right". Owner and Manager; the shop is asked for its number again at this moment. */
export async function reconcileAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const input = schema.parse(fields(data, ["itemId", "side"]));
    const result = await reconcile(db, suiteRuntime(), actor, input.itemId, input.side);
    revalidatePath("/", "layout");
    return { ok: true, message: result.message };
  });
}

export async function dismissShortfallAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const id = idField("a shortfall").parse(fields(data, ["id"]).id);
    await dismissShortfall(db, actor, id);
    revalidatePath("/reconciliation");
    return { ok: true, message: "Marked as dealt with." };
  });
}
