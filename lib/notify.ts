import "server-only";
import { peso } from "@/lib/pricing";
import { fmtWindow } from "@/lib/time";
import type { BookingRow, Inquiry } from "@/lib/types";
import { occasionLabel } from "@/lib/types";

// Optional email alerts through Resend. Without RESEND_API_KEY this does
// nothing at all: the admin inbox is the source of truth, email is a courtesy.

const TO = "villawellsha@gmail.com";

async function send(subject: string, text: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || "Villa Wellsha website <onboarding@resend.dev>",
        to: [TO],
        subject,
        text,
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Never let an email problem break a booking or an inquiry.
  }
}

export function notifyInquiry(i: Omit<Inquiry, "id">): Promise<void> {
  const lines = [
    `Type: ${i.type}`,
    `Name: ${i.name}`,
    `Mobile: ${i.mobile}`,
    i.email ? `Email: ${i.email}` : null,
    i.occasion ? `Occasion: ${occasionLabel(i.occasion)}` : null,
    i.preferred_date ? `Preferred date: ${i.preferred_date}` : null,
    i.pax ? `Guests: ${i.pax}` : null,
    i.budget ? `Budget: ${i.budget}` : null,
    "",
    i.message,
    "",
    "Open the admin inbox to reply: /admin/inquiries",
  ];
  return send(`New ${i.type} from ${i.name}`, lines.filter((l) => l !== null).join("\n"));
}

export function notifyBooking(b: BookingRow): Promise<void> {
  const lines = [
    `Booking ${b.code} (pending)`,
    `Package: ${b.package_name}`,
    `When: ${fmtWindow(b.start_at, b.end_at)}`,
    `Guest: ${b.guest_name}, ${b.mobile}${b.email ? `, ${b.email}` : ""}`,
    `Guests: ${b.pax}`,
    `Occasion: ${occasionLabel(b.occasion)}`,
    `Total: ${peso(b.total)} · deposit due ${peso(b.deposit_due)}`,
    b.requests ? `Requests: ${b.requests}` : null,
    "",
    `Confirm or decline: /admin/bookings/${b.id}`,
  ];
  return send(`New booking request ${b.code} from ${b.guest_name}`, lines.filter((l) => l !== null).join("\n"));
}
