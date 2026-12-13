"use server";

import { visible } from "@/lib/content";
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

export async function sendEnquiry(
  _previous: EnquiryState,
  form: FormData,
): Promise<EnquiryState> {
  const fields: EnquiryFields = {
    name: text(form, "name").trim(),
    mobile: text(form, "mobile").trim(),
    occasion: text(form, "occasion").trim(),
    message: text(form, "message").trim(),
  };

  const errors = validateAll(fields, visible.occasions);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const thanks: EnquiryState = {
    status: "success",
    firstName: fields.name.split(/\s+/)[0],
    mobile: fields.mobile,
  };

  // Spam traps. Both are dropped silently behind the normal thank-you.
  if (text(form, "company_website") !== "") return thanks;
  const startedAt = Number(text(form, "started_at"));
  if (startedAt > 0 && Date.now() - startedAt < MIN_FILL_MS) return thanks;

  const webhook = process.env.SHEET_WEBHOOK_URL;
  if (!webhook) {
    console.error("Enquiry not sent: SHEET_WEBHOOK_URL is not set.");
    return { status: "error" };
  }

  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: fields.name,
        mobile: normaliseMobile(fields.mobile),
        occasion: fields.occasion,
        message: fields.message,
        submittedAt: manilaTimestamp(),
        page: text(form, "page").slice(0, 300) || "/",
      }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!response.ok) {
      // Log the status only. Never log what the visitor typed.
      console.error(`Enquiry not sent: webhook answered ${response.status}.`);
      return { status: "error" };
    }
  } catch (error) {
    console.error(
      `Enquiry not sent: ${error instanceof Error ? error.name : "unknown error"}.`,
    );
    return { status: "error" };
  }

  return thanks;
}
