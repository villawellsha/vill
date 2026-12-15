"use server";

import { revalidatePath } from "next/cache";
import { guarded } from "@/lib/action";
import { suite } from "@/lib/suite-app";
import type { ActionResult } from "@/lib/utils";

// Both actions are Owner only: `guarded` checks the role before anything runs.

/** "Retry now": puts failed events back in the queue and tries to deliver. */
export async function retryAction(_previous: ActionResult, _data: FormData): Promise<ActionResult> {
  void _data;
  return guarded(async () => {
    const result = await suite.retryNow();
    revalidatePath("/admin", "layout");
    if (result.requeued === 0) return { ok: true, message: "Nothing had failed. Waiting updates were tried again." };
    const left = result.requeued - result.drain.sent;
    return {
      ok: true,
      message: `${result.requeued} failed update${result.requeued === 1 ? "" : "s"} put back in the queue; ${result.drain.sent} delivered just now${left > 0 ? `, ${left} still waiting` : ""}.`,
    };
  });
}

/** "Send test": one harmless test event to one neighbour, delivered at once. */
export async function sendTestAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const result = await suite.sendTest(String(data.get("target") ?? ""));
    revalidatePath("/admin", "layout");
    return { ok: result.ok, message: result.message };
  });
}
