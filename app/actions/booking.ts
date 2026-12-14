"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { clientIp } from "@/lib/auth-server";
import { notifyBooking } from "@/lib/notify";
import { hit, isLimited } from "@/lib/ratelimit";
import { createPublicBooking } from "@/lib/services/bookings";
import { fieldErrors, guestDetailsSchema, selectionSchema } from "@/lib/validation";

export type BookingState = { message?: string; errors?: Record<string, string>; unavailable?: boolean };

const payloadSchema = z.object({ selection: selectionSchema, details: guestDetailsSchema });
const MAX_PER_HOUR = 5;

/** Step ⑤: create the PENDING booking. Everything is re-validated and re-priced here. */
export async function submitBooking(payload: unknown): Promise<BookingState> {
  const parsed = payloadSchema.safeParse(payload);
  if (!parsed.success) {
    const details = guestDetailsSchema.safeParse((payload as { details?: unknown } | null)?.details);
    return details.success
      ? { message: "Something about your dates changed. Please start again.", unavailable: true }
      : { message: "Please check your details.", errors: fieldErrors(details.error) };
  }
  const { selection, details } = parsed.data;

  const ip = await clientIp();
  if (await isLimited("booking", ip, MAX_PER_HOUR, 3600_000)) {
    return { message: "You have sent several booking requests in the last hour. Please call or message us on Facebook to continue." };
  }

  const result = await createPublicBooking({
    packageSlug: selection.pkg,
    sel: selection.kind === "stay" ? { checkIn: selection.check_in, checkOut: selection.check_out } : { date: selection.date },
    pax: selection.pax,
    ...details,
  });
  if (!result.ok) return { message: result.message, unavailable: true };

  await hit("booking", ip);
  await notifyBooking(result.booking);
  redirect(`/confirmation/${result.booking.code}`);
}
