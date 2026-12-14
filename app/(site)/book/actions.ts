"use server";

import { redirect } from "next/navigation";
import { createBooking } from "@/lib/bookings";
import { getDb } from "@/lib/db";
import { publicAction, type PublicResult } from "@/lib/public-action";

export type ReservePayload = {
  packageId: number;
  slotId: number;
  date: string;
  guests: number;
  occasion: string;
  name: string;
  mobile: string;
  email: string;
  notes: string;
  reference: string;
  agree: boolean;
  idempotencyKey: string;
  website: string;
};

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** The browser sends the choice and the guest's details only; the server works out every price. */
export async function reserve(payload: ReservePayload): Promise<PublicResult> {
  let destination = "";
  const result = await publicAction(async () => {
    const p = (payload ?? {}) as Partial<ReservePayload>;
    const booking = await createBooking(await getDb(), {
      packageId: Number(p.packageId),
      slotId: Number(p.slotId),
      date: text(p.date),
      guests: Number(p.guests),
      occasion: text(p.occasion),
      name: text(p.name),
      mobile: text(p.mobile),
      email: text(p.email),
      notes: text(p.notes),
      reference: text(p.reference),
      agree: p.agree === true,
      idempotencyKey: text(p.idempotencyKey),
      website: text(p.website),
      source: "online",
      paymentMethod: "gcash",
    });
    // A filled honeypot is dropped without a word.
    if (booking.dropped) return { ok: true, message: "Thank you. Your request was received." };
    if (!booking.token) {
      return { ok: false, message: `This booking was already submitted as ${booking.code}. Please open it with the link you were given, or call us.` };
    }
    destination = `/booking/${booking.token}`;
    return { ok: true, message: "" };
  });
  if (destination) redirect(destination);
  return result;
}
