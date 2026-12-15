"use server";

import { revalidatePath } from "next/cache";
import { guarded } from "@/lib/action";
import { suite } from "@/lib/suite-app";
import type { ActionResult } from "@/lib/utils";

// Both actions are for the Owner alone (SPEC-07 section 4.4). The kit does not check the role: `guarded` does.

/** Puts failed events back in the queue and tries to deliver them now. */
export async function retryNowAction(_p: ActionResult, _data: FormData): Promise<ActionResult> {
  void _data;
  return guarded(async () => {
    const result = await suite.retryNow();
    revalidatePath("/integration");
    revalidatePath("/admin", "layout");
    if (!result.drain.enabled) return { ok: false, message: "SUITE_SECRET is not set on this app, so nothing can be sent." };
    const parts = [`${result.requeued} put back in the queue`, `${result.drain.sent} delivered`];
    if (result.drain.deferred > 0) parts.push(`${result.drain.deferred} still waiting`);
    if (result.drain.failed > 0) parts.push(`${result.drain.failed} refused again`);
    return { ok: result.drain.failed === 0, message: `${parts.join(", ")}.` };
  }, "owner");
}

/** Sends a harmless test event to one neighbour and says what happened. */
export async function sendTestAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const result = await suite.sendTest(String(data.get("target") ?? ""));
    revalidatePath("/integration");
    return result;
  }, "owner");
}
