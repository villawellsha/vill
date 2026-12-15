"use server";

import { revalidatePath } from "next/cache";
import { act } from "@/lib/action";
import { rebuildFromLedger } from "@/lib/stock";
import type { ActionResult } from "@/lib/utils";

export async function rebuildAction(): Promise<ActionResult> {
  return act("full-owner", async ({ db, actor }) => {
    const fixed = await rebuildFromLedger(db, actor);
    revalidatePath("/", "layout");
    return { ok: true, message: fixed === 0 ? "Nothing needed fixing: the cache already matched the ledger." : `Rebuilt ${fixed} item${fixed === 1 ? "" : "s"} from the ledger.` };
  });
}
