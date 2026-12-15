"use server";

import { bookingRuntime, fetchAvailability, postEnquiry, type DatePackage } from "@/lib/booking";
import { visible } from "@/lib/content";
import { isRealDate, manilaToday } from "@/lib/dates";
import {
  normaliseMobile,
  validateAll,
  type EnquiryFields,
  type FieldErrors,
} from "@/lib/validation";

export type EnquiryState =
  | { status: "idle" }
  | { status: "invalid"; errors: FieldErrors }
  | { status: "error" }
  | { status: "success"; firstName: string; mobile: string };

const MIN_FILL_MS = 3000;

function text(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

function manilaTimestamp(): string {
  // "2026-12-13 16:40:05" in Asia/Manila.
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Manila",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date());
}

/** The Google Sheet step. True only when the sheet's web app accepted the row. */
async function postToSheet(webhook: string, body: Record<string, unknown>): Promise<boolean> {
  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (response.ok) return true;
    // Log the status only. Never log what the visitor typed.
    console.error(`Enquiry not sent to the sheet: webhook answered ${response.status}.`);
  } catch (error) {
    console.error(
      `Enquiry not sent to the sheet: ${error instanceof Error ? error.name : "unknown error"}.`,
    );
  }
  return false;
}

export async function sendEnquiry(
  _previous: EnquiryState,
  form: FormData,
): Promise<EnquiryState> {
  const fields: EnquiryFields = {
    name: text(form, "name").trim(),
    mobile: text(form, "mobile").trim(),
    occasion: text(form, "occasion").trim(),
    message: text(form, "message").trim(),
    preferred_date: text(form, "preferred_date").trim(),
    guests: text(form, "guests").trim(),
  };

  const errors = validateAll(fields, visible.occasions);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const thanks: EnquiryState = {
    status: "success",
    firstName: fields.name.split(/\s+/)[0],
    mobile: fields.mobile,
  };

  // Spam traps. Both are dropped silently behind the normal thank-you,
  // before anything is sent anywhere.
  if (text(form, "company_website") !== "") return thanks;
  const startedAt = Number(text(form, "started_at"));
  if (startedAt > 0 && Date.now() - startedAt < MIN_FILL_MS) return thanks;

  const booking = bookingRuntime();
  const webhook = process.env.SHEET_WEBHOOK_URL;
  if (!booking && !webhook) {
    console.error("Enquiry not sent: neither the booking system link nor SHEET_WEBHOOK_URL is set.");
    return { status: "error" };
  }

  const mobile = normaliseMobile(fields.mobile);

  // 1. The booking system is the record (SPEC-07 section 6.1).
  const booked = booking
    ? await postEnquiry(booking, {
        name: fields.name,
        mobile,
        occasion: fields.occasion,
        preferred_date: fields.preferred_date || null,
        guests: fields.guests ? Number(fields.guests) : null,
        message: fields.message,
      })
    : false;

  // 2. The sheet is the backup. It is tried whatever the booking system said.
  const sheeted = webhook
    ? await postToSheet(webhook, {
        name: fields.name,
        mobile,
        occasion: fields.occasion,
        message: fields.message,
        submittedAt: manilaTimestamp(),
        page: text(form, "page").slice(0, 300) || "/",
        ...(fields.preferred_date ? { preferredDate: fields.preferred_date } : {}),
        ...(fields.guests ? { guests: Number(fields.guests) } : {}),
      })
    : false;

  // Success only if somebody really has the enquiry. Never pretend.
  return booked || sheeted ? thanks : { status: "error" };
}

export type DateCheckState =
  | { status: "idle" }
  | { status: "invalid"; reason: "format" | "past" }
  /** The booking system did not answer (or the link is off). */
  | { status: "unavailable"; date: string }
  | { status: "result"; date: string; packages: DatePackage[] };

/**
 * "Check your date": this server asks the booking system; the visitor's
 * browser never talks to it. Always asked live, never cached.
 */
export async function checkDate(_previous: DateCheckState, form: FormData): Promise<DateCheckState> {
  const date = text(form, "date").trim();
  if (!isRealDate(date)) return { status: "invalid", reason: "format" };
  if (date < manilaToday()) return { status: "invalid", reason: "past" };

  const booking = bookingRuntime();
  if (!booking) return { status: "unavailable", date };
  const packages = await fetchAvailability(booking, date);
  if (!packages) return { status: "unavailable", date };
  return { status: "result", date, packages };
}
