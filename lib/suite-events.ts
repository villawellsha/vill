// SPEC-07 section 6.2, book side: what the stockroom hears about a booking.
// The event row is written with the same transaction handle as the change
// that caused it, so it exists exactly when the change does.
import type { Db } from "./db-core";
import { readSuiteConfig } from "./suite/config";
import { enqueueEvent } from "./suite/outbox";
import type { Booking } from "./types";

export type BookingEventType = "booking.confirmed" | "booking.changed" | "booking.cancelled" | "booking.completed";

/** Exactly SUITE-CONTRACT.md: these eight fields and nothing else. */
export type BookingEventPayload = {
  code: string;
  date: string;
  start: string;
  end: string;
  ends_next_day: boolean;
  package: string;
  guests: number;
  status: "confirmed" | "cancelled" | "completed";
};

type EventSource = Pick<Booking, "code" | "event_date" | "start_at" | "end_at" | "package_snapshot" | "guests">;

/**
 * Built field by field from an explicit list, never by copying the booking:
 * the guest's name, mobile, email, notes and anything about payments cannot
 * end up in it (section 3: guest details never cross between apps).
 */
export function bookingEventPayload(booking: EventSource, status: BookingEventPayload["status"]): BookingEventPayload {
  return {
    code: booking.code,
    date: booking.event_date,
    start: booking.start_at.slice(11, 16),
    end: booking.end_at.slice(11, 16),
    ends_next_day: booking.end_at.slice(0, 10) > booking.start_at.slice(0, 10),
    package: booking.package_snapshot,
    guests: booking.guests,
    status,
  };
}

const STATUS_OF: Record<BookingEventType, (current: Booking["status"]) => BookingEventPayload["status"] | null> = {
  "booking.confirmed": () => "confirmed",
  "booking.cancelled": () => "cancelled",
  "booking.completed": () => "completed",
  // A change keeps the status the booking has; a pending booking is not known to the stockroom.
  "booking.changed": (current) => (current === "pending" ? null : current),
};

/**
 * Queues one event for the stockroom. `t` must be the transaction that makes
 * the change. Does nothing when SUITE_URL_STOCK is unset (the link is off).
 * Returns the event id, or null when nothing was queued.
 */
export async function queueBookingEvent(t: Db, bookingId: number, type: BookingEventType): Promise<string | null> {
  const config = readSuiteConfig("book");
  if (!config.urls.stock) return null;
  const booking = await t.get<EventSource & Pick<Booking, "status">>(
    "select code, event_date, start_at, end_at, package_snapshot, guests, status from bookings where id = $1",
    [bookingId],
  );
  if (!booking) return null;
  const status = STATUS_OF[type](booking.status);
  if (!status) return null;
  return enqueueEvent(t, { target: "stock", type, payload: bookingEventPayload(booking, status) }, { config });
}
