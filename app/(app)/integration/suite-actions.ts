"use server";

import { revalidatePath } from "next/cache";
import { ownerAction } from "@/lib/action";
import { suite } from "@/lib/suite-app";
import type { ActionResult } from "@/lib/utils";

// The status page's two buttons. The kit does not check who is asking, so both
// go through ownerAction: no session, a viewer and a Manager are rejected first.

/** Queues every failed event again and tries to deliver at once. */
export async function retryNowAction(): Promise<ActionResult> {
  return ownerAction(async () => {
    const { requeued, drain } = await suite.retryNow();
    revalidatePath("/", "layout");
    const waiting = requeued - drain.sent;
    return {
      ok: true,
      message:
        requeued === 0
          ? "There was nothing to retry."
          : `${requeued} event${requeued === 1 ? "" : "s"} queued again, ${drain.sent} delivered${waiting > 0 ? `, ${waiting} still waiting for the other app` : ""}.`,
    };
  });
}

/** Sends the built-in test event to one neighbour and says what happened. */
export async function sendTestAction(target: string): Promise<ActionResult> {
  return ownerAction(async () => {
    const result = await suite.sendTest(target);
    revalidatePath("/", "layout");
    return result;
  });
}
