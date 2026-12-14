"use server";

import { clientIp } from "@/lib/auth-server";
import { passedTimeCheck } from "@/lib/form-token";
import { notifyInquiry } from "@/lib/notify";
import { hit, isLimited } from "@/lib/ratelimit";
import { insertInquiry } from "@/lib/repo/inquiries";
import { nowManila } from "@/lib/time";
import { fieldErrors, inquirySchema } from "@/lib/validation";

export type InquiryState =
  | { status: "idle" }
  | { status: "ok" }
  | { status: "error"; message?: string; errors?: Record<string, string> };

const MAX_PER_WINDOW = 5;
const WINDOW_MS = 10 * 60_000;

export async function submitInquiry(_prev: InquiryState, formData: FormData): Promise<InquiryState> {
  const raw = Object.fromEntries([...formData.entries()].filter(([, v]) => typeof v === "string")) as Record<string, string>;

  // Bots: a filled honeypot or a too-fast submit is dropped, and the sender is
  // shown the normal thank-you so they learn nothing.
  if (raw.website || !passedTimeCheck(raw.form_token)) return { status: "ok" };

  const parsed = inquirySchema.safeParse(raw);
  if (!parsed.success) return { status: "error", errors: fieldErrors(parsed.error) };
  const d = parsed.data;
  if (d.type === "message" && d.message.length < 2) {
    return { status: "error", errors: { message: "Please write a short message." } };
  }
  if (d.type === "consultation" && !d.preferred_date) {
    return { status: "error", errors: { preferred_date: "Pick a preferred date." } };
  }
  if (d.type === "quote") {
    const errors: Record<string, string> = {};
    if (!d.occasion) errors.occasion = "Choose an occasion.";
    if (!d.pax) errors.pax = "How many guests?";
    if (Object.keys(errors).length) return { status: "error", errors };
  }

  const ip = await clientIp();
  if (await isLimited("inquiry", ip, MAX_PER_WINDOW, WINDOW_MS)) {
    return { status: "error", message: "You have sent several messages in a few minutes. Please call or message us on Facebook instead." };
  }
  await hit("inquiry", ip);

  const message = [d.preferred_time ? `Preferred time: ${d.preferred_time}` : null, d.message].filter(Boolean).join("\n");
  const inquiry = {
    type: d.type,
    name: d.name,
    mobile: d.mobile,
    email: d.email,
    occasion: d.occasion,
    preferred_date: d.preferred_date,
    pax: d.pax,
    budget: d.budget,
    message,
    status: "new" as const,
    notes: "",
    created_at: nowManila(),
  };
  await insertInquiry(inquiry);
  await notifyInquiry(inquiry);
  return { status: "ok" };
}
