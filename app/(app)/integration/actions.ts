"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { suite } from "@/lib/suite-app";
import type { ActionResult } from "@/lib/utils";

// Owner only, like the rest of this app: requireSession accepts the admin
// password or the suite Owner role and sends everyone else away.

/** "Retry now": puts failed events back in the queue and tries to deliver them. */
export async function retryAction(_previous: ActionResult, _data: FormData): Promise<ActionResult> {
  void _data;
  await requireSession();
  try {
    const result = await suite.retryNow();
    revalidatePath("/", "layout");
    if (result.requeued === 0) return { ok: true, message: "Nothing had failed, so there was nothing to retry." };
    const left = result.requeued - result.drain.sent;
    return left <= 0
      ? { ok: true, message: `Sent again: ${result.drain.sent}.` }
      : { ok: false, message: `Tried again: ${result.drain.sent} sent, ${left} still waiting. The table below says why.` };
  } catch {
    return { ok: false, message: "The retry could not be started. Nothing was lost; please try again." };
  }
}

/** "Send test": one harmless event to one neighbour, to see the link work end to end. */
export async function sendTestAction(target: string, _previous: ActionResult, _data: FormData): Promise<ActionResult> {
  void _data;
  await requireSession();
  const result = await suite.sendTest(target);
  revalidatePath("/", "layout");
  return result;
}
