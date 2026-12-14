"use server";

import { revalidatePath } from "next/cache";
import { fields, guarded, wholeNumber } from "@/lib/action";
import { cancelBooking, completeBooking, renewToken, saveAdminNotes } from "@/lib/bookings";
import { getDb } from "@/lib/db";
import { recordPayment, rejectPayment, verifyPayment } from "@/lib/payments";
import type { PaymentKind } from "@/lib/types";
import type { ActionResult } from "@/lib/utils";

const id = (data: FormData, name: string) => {
  const n = Number(data.get(name));
  return Number.isInteger(n) && n > 0 ? n : 0;
};

const refresh = () => revalidatePath("/admin", "layout");

export async function verifyPaymentAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await verifyPayment(await getDb(), id(data, "paymentId"));
    refresh();
    return { ok: true, message: "Payment verified." };
  });
}

export async function rejectPaymentAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await rejectPayment(await getDb(), id(data, "paymentId"));
    refresh();
    return { ok: true, message: "Payment rejected." };
  });
}

export async function recordPaymentAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const f = fields(data, ["kind", "amount", "method", "reference", "note"] as const);
    await recordPayment(await getDb(), id(data, "bookingId"), {
      kind: f.kind as PaymentKind,
      amount: wholeNumber(f.amount),
      method: f.method as "gcash" | "cash",
      reference: f.reference,
      note: f.note,
    });
    refresh();
    return { ok: true, message: "Payment recorded." };
  });
}

export async function cancelBookingAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await cancelBooking(await getDb(), id(data, "bookingId"), String(data.get("reason") ?? ""));
    refresh();
    return { ok: true, message: "Booking cancelled. The hall and rooms are free again." };
  });
}

export async function completeBookingAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await completeBooking(await getDb(), id(data, "bookingId"));
    refresh();
    return { ok: true, message: "Booking marked completed." };
  });
}

export async function saveNotesAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await saveAdminNotes(await getDb(), id(data, "bookingId"), String(data.get("notes") ?? ""));
    refresh();
    return { ok: true, message: "Notes saved." };
  });
}

export type LinkResult = ActionResult & { link?: string };

/** Makes a new guest link, replacing the old one. The link is shown once and never stored. */
export async function renewLinkAction(_p: LinkResult, data: FormData): Promise<LinkResult> {
  return guarded<LinkResult>(async () => {
    const token = await renewToken(await getDb(), id(data, "bookingId"));
    const base = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
    return { ok: true, message: "New link made. The old link no longer works. Copy it now: it is not shown again.", link: `${base}/booking/${token}` };
  });
}
