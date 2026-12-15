"use server";

import { revalidatePath } from "next/cache";
import { act } from "@/lib/action";
import { suite } from "@/lib/suite-app";
import type { ActionResult } from "@/lib/utils";

// The kit does not check who is asking: both actions are for the owner only
// (not the suite Manager), checked here on every call.

export async function retryFailedAction(_previous: ActionResult, _data: FormData): Promise<ActionResult> {
  void _previous;
  void _data;
  return act("full-owner", async () => {
    const result = await suite.retryNow();
    revalidatePath("/", "layout");
    if (result.requeued === 0) return { ok: true, message: "Nothing had failed: there was nothing to retry." };
    return {
      ok: true,
      message: `Queued ${result.requeued} failed message${result.requeued === 1 ? "" : "s"} again: ${result.drain.sent} delivered now, ${result.drain.deferred} will be tried again later, ${result.drain.failed} refused again.`,
    };
  });
}

export async function sendTestAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("full-owner", async () => {
    const result = await suite.sendTest(data.get("target"));
    revalidatePath("/integration");
    return { ok: result.ok, message: result.message };
  });
}
