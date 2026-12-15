"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createBlock, deleteBlock } from "@/lib/blocks";
import { isDate, isTime } from "@/lib/dates";
import { RuleError } from "@/lib/errors";
import { fields, guarded, wholeNumber } from "@/lib/action";
import { cancelBooking, completeBooking, createBooking, renewToken, saveAdminNotes } from "@/lib/bookings";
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

// ── Staff bookings and blocks ─────────────────────────────────────────────


/** A phone or walk-in booking: same rules, but today and past dates are allowed and the first payment may be cash. */
export async function createStaffBookingAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  let destination = "";
  const result = await guarded(async () => {
    const f = fields(data, ["date", "slotId", "guests", "name", "mobile", "email", "occasion", "notes", "method", "reference", "idempotencyKey", "staffName", "enquiryId"] as const);
    const db = await getDb();
    const slot = await db.get<{ id: number; package_id: number }>("select id, package_id from package_slots where id = $1", [wholeNumber(f.slotId) || 0]);
    if (!slot) throw new RuleError("Choose a package and time slot.");
    const booking = await createBooking(db, {
      packageId: slot.package_id,
      slotId: slot.id,
      date: f.date,
      guests: wholeNumber(f.guests),
      name: f.name,
      mobile: f.mobile,
      email: f.email,
      occasion: f.occasion,
      notes: f.notes,
      idempotencyKey: f.idempotencyKey,
      source: "staff",
      paymentMethod: f.method === "cash" ? "cash" : "gcash",
      reference: f.reference,
      confirmNow: data.get("confirmNow") === "on",
      staffName: f.staffName,
      enquiryId: f.enquiryId ? wholeNumber(f.enquiryId) || 0 : null,
    });
    refresh();
    destination = `/admin/bookings/${booking.id}`;
    return { ok: true, message: "" };
  });
  if (destination) redirect(destination);
  return result;
}

export async function createBlockAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const f = fields(data, ["space", "startDate", "startTime", "endDate", "endTime", "reason"] as const);
    if (!isDate(f.startDate) || !isDate(f.endDate) || !isTime(f.startTime) || !isTime(f.endTime)) throw new RuleError("Enter a valid start and end date and time.");
    await createBlock(await getDb(), {
      hallId: f.space === "villa" ? null : wholeNumber(f.space),
      startAt: `${f.startDate} ${f.startTime}`,
      endAt: `${f.endDate} ${f.endTime}`,
      reason: f.reason,
    });
    refresh();
    return { ok: true, message: "Block added. Guests can no longer book that space for that time." };
  });
}

export async function deleteBlockAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    await deleteBlock(await getDb(), id(data, "blockId"));
    refresh();
    return { ok: true, message: "Block removed." };
  });
}
