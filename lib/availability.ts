import { addDays, addHours, diffDays } from "@/lib/time";
import { BLOCKING_STATUSES, type BookingStatus, type Package } from "@/lib/types";

// The availability engine. Pure functions only: no database, no clock. The
// caller passes in the bookings, blackouts, buffer and "now".

export interface Interval {
  start_at: string;
  end_at: string;
}
export interface BookingWindow extends Interval {
  units: number;
}
export type WindowSelection = { date: string } | { checkIn: string; checkOut: string };

type WindowPackage = Pick<Package, "kind" | "start_time" | "end_time" | "end_day_offset">;

/** Turn a guest's date choice into the booking's start, end and units. */
export function deriveWindow(pkg: WindowPackage, sel: WindowSelection): BookingWindow {
  if (pkg.kind === "stay") {
    if (!("checkIn" in sel)) throw new Error("A stay needs check-in and check-out dates.");
    const nights = diffDays(sel.checkIn, sel.checkOut);
    if (nights < 1) throw new Error("Check-out must be after check-in.");
    return {
      start_at: `${sel.checkIn}T${pkg.start_time}`,
      end_at: `${sel.checkOut}T${pkg.end_time}`,
      units: nights,
    };
  }
  if (!("date" in sel)) throw new Error("An event needs a date.");
  return {
    start_at: `${sel.date}T${pkg.start_time}`,
    end_at: `${addDays(sel.date, pkg.end_day_offset)}T${pkg.end_time}`,
    units: 1,
  };
}

/** Plain overlap of two half-open intervals. Touching ends do not overlap. */
export function intervalsOverlap(a: Interval, b: Interval): boolean {
  return a.start_at < b.end_at && b.start_at < a.end_at;
}

/** Two bookings conflict unless at least `bufferHours` separate them. */
export function bookingsConflict(a: Interval, b: Interval, bufferHours: number): boolean {
  return a.start_at < addHours(b.end_at, bufferHours) && b.start_at < addHours(a.end_at, bufferHours);
}

export interface BookingLike extends Interval {
  id: number;
  code: string;
  status: BookingStatus;
}
export interface BlackoutLike extends Interval {
  id: number;
  reason: string;
}
export interface AvailabilityContext<B extends BookingLike = BookingLike, K extends BlackoutLike = BlackoutLike> {
  bookings: B[];
  blackouts: K[];
  bufferHours: number;
  /** Manila "YYYY-MM-DDTHH:mm" */
  now: string;
}

export type Holder<B extends BookingLike = BookingLike, K extends BlackoutLike = BlackoutLike> =
  | { type: "booking"; booking: B }
  | { type: "blackout"; blackout: K };

/**
 * Who holds the venue during `window`? Only blocking bookings (confirmed,
 * ongoing, completed) count; a blackout blocks exactly its own interval.
 */
export function findHolder<B extends BookingLike, K extends BlackoutLike>(
  window: Interval,
  ctx: Pick<AvailabilityContext<B, K>, "bookings" | "blackouts" | "bufferHours">,
  excludeBookingId?: number,
): Holder<B, K> | null {
  for (const booking of ctx.bookings) {
    if (booking.id === excludeBookingId) continue;
    if (!BLOCKING_STATUSES.includes(booking.status)) continue;
    if (bookingsConflict(window, booking, ctx.bufferHours)) return { type: "booking", booking };
  }
  for (const blackout of ctx.blackouts) {
    if (intervalsOverlap(window, blackout)) return { type: "blackout", blackout };
  }
  return null;
}

export type Availability<B extends BookingLike = BookingLike, K extends BlackoutLike = BlackoutLike> =
  | { ok: true }
  | { ok: false; reason: "too_many_guests" | "past" }
  | { ok: false; reason: "booking" | "blackout"; holder: Holder<B, K> };

/** Is this package bookable for this window and guest count? */
export function checkAvailability<B extends BookingLike, K extends BlackoutLike>(
  pkg: Pick<Package, "max_pax">,
  window: Interval,
  pax: number,
  ctx: AvailabilityContext<B, K>,
): Availability<B, K> {
  if (pax > pkg.max_pax) return { ok: false, reason: "too_many_guests" };
  if (window.start_at <= ctx.now) return { ok: false, reason: "past" };
  const holder = findHolder(window, ctx);
  if (holder) return { ok: false, reason: holder.type, holder };
  return { ok: true };
}
