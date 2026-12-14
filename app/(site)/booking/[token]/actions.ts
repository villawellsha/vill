"use server";

import { revalidatePath } from "next/cache";
import { findBookingByToken } from "@/lib/bookings";
import { getDb } from "@/lib/db";
import { submitGuestPayment } from "@/lib/payments";
import { publicAction } from "@/lib/public-action";
import type { ActionResult } from "@/lib/utils";

/** The guest sends the balance or the damage deposit. The secret token is the only key. */
export async function submitPayment(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return publicAction(async () => {
    const token = String(data.get("token") ?? "");
    const kind = data.get("kind") === "damage_deposit" ? "damage_deposit" : "balance";
    const db = await getDb();
    const booking = await findBookingByToken(db, token);
    if (!booking) return { ok: false, message: "This booking link is not valid any more. Please ask us for a new link." };
    await submitGuestPayment(db, booking.id, kind, String(data.get("reference") ?? ""));
    revalidatePath("/booking/[token]", "page");
    return { ok: true, message: "Thank you. We received your reference number and will check the payment." };
  });
}
