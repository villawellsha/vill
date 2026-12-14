import {
  checkAvailability,
  deriveWindow,
  findHolder,
  intervalsOverlap,
  type AvailabilityContext,
  type BookingWindow,
  type Holder,
  type WindowSelection,
} from "@/lib/availability";
import { tx } from "@/lib/db";
import { depositFor, quote, type Quote } from "@/lib/pricing";
import { insertBlackout, listBlackouts } from "@/lib/repo/blackouts";
import {
  getBooking,
  insertBooking,
  listBlockingBookings,
  nextBookingCode,
  setBookingStatus,
} from "@/lib/repo/bookings";
import { getPackage, getPackageBySlug, listPackages } from "@/lib/repo/packages";
import { insertPayment } from "@/lib/repo/payments";
import { getSettings } from "@/lib/repo/settings";
import { addDays, addMonths, dateOf, eachDate, fmtWindow, nowManila } from "@/lib/time";
import type {
  Blackout,
  BlackoutSource,
  BookingRow,
  BookingSource,
  BookingStatus,
  Package,
  PackageKind,
  PaymentKind,
  PaymentMethod,
} from "@/lib/types";

// Booking rules that need the database: availability against live data,
// creating bookings, and status changes. No SQL here: it all goes through
// lib/repo, and the rules themselves live in lib/availability + lib/pricing.

export type VenueContext = AvailabilityContext<BookingRow, Blackout>;
export type VenueHolder = Holder<BookingRow, Blackout>;

export async function venueContext(): Promise<VenueContext> {
  return {
    bookings: await listBlockingBookings(),
    blackouts: await listBlackouts(),
    bufferHours: (await getSettings()).buffer_hours,
    now: nowManila(),
  };
}

export async function priceFor(pkg: Package, window: BookingWindow, pax: number): Promise<Quote> {
  const s = await getSettings();
  return quote(pkg, dateOf(window.start_at), window.units, pax, {
    weekendDays: s.weekend_days,
    depositPercent: s.deposit_percent,
  });
}

export function describeHolder(holder: VenueHolder): string {
  if (holder.type === "booking") {
    const b = holder.booking;
    return `booking ${b.code} (${b.guest_name}, ${fmtWindow(b.start_at, b.end_at)}, ${b.status})`;
  }
  const k = holder.blackout;
  return `a blackout (${k.reason || k.source}, ${fmtWindow(k.start_at, k.end_at)})`;
}

export interface Offer {
  pkg: Package;
  window: BookingWindow;
  quote: Quote;
}

/** Active packages of this kind that are free for the dates and fit the guest count. */
export async function offersFor(kind: PackageKind, sel: WindowSelection, pax: number): Promise<Offer[]> {
  const ctx = await venueContext();
  const offers: Offer[] = [];
  for (const pkg of await listPackages({ activeOnly: true })) {
    if (pkg.kind !== kind) continue;
    let window: BookingWindow;
    try {
      window = deriveWindow(pkg, sel);
    } catch {
      continue;
    }
    if (!checkAvailability(pkg, window, pax, ctx).ok) continue;
    offers.push({ pkg, window, quote: await priceFor(pkg, window, pax) });
  }
  return offers;
}

/** Dates in `month` on which this package cannot start (taken, blacked out or past). */
export async function unavailableDates(pkg: Package, month: string, ctx?: VenueContext): Promise<string[]> {
  ctx ??= await venueContext();
  const out: string[] = [];
  for (const date of eachDate(`${month}-01`, `${addMonths(month, 1)}-01`)) {
    const sel = pkg.kind === "stay" ? { checkIn: date, checkOut: addDays(date, 1) } : { date };
    if (!checkAvailability(pkg, deriveWindow(pkg, sel), 1, ctx).ok) out.push(date);
  }
  return out;
}

export interface BookingDetails {
  guest_name: string;
  mobile: string;
  email: string | null;
  occasion: string;
  requests: string;
  pax: number;
}

export type CreateResult =
  | { ok: true; booking: BookingRow }
  | { ok: false; message: string; holder?: VenueHolder };

function codePrefix(now: string): string {
  return `VW-${now.slice(2, 4)}${now.slice(5, 7)}-`;
}

function unavailableMessage(reason: "too_many_guests" | "past" | "booking" | "blackout", pkg: Package): string {
  if (reason === "too_many_guests") return `${pkg.name} takes up to ${pkg.max_pax} guests.`;
  if (reason === "past") return "That date has already passed. Pick a future date.";
  return "Sorry, that date was just taken. Please pick another date.";
}

/** A guest's request from the website. Always PENDING; must be available right now. */
export async function createPublicBooking(input: { packageSlug: string; sel: WindowSelection } & BookingDetails): Promise<CreateResult> {
  return tx(async () => {
    const pkg = await getPackageBySlug(input.packageSlug);
    if (!pkg || !pkg.active) return { ok: false, message: "That package is no longer offered." };
    let window: BookingWindow;
    try {
      window = deriveWindow(pkg, input.sel);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    const avail = checkAvailability(pkg, window, input.pax, await venueContext());
    if (!avail.ok) return { ok: false, message: unavailableMessage(avail.reason, pkg) };
    const q = await priceFor(pkg, window, input.pax);
    const now = nowManila();
    const id = await insertBooking({
      code: await nextBookingCode(codePrefix(now)),
      package_id: pkg.id,
      kind: pkg.kind,
      occasion: input.occasion,
      guest_name: input.guest_name,
      mobile: input.mobile,
      email: input.email,
      pax: input.pax,
      requests: input.requests,
      start_at: window.start_at,
      end_at: window.end_at,
      units: window.units,
      subtotal: q.subtotal,
      extra_pax_total: q.extra_pax_total,
      total: q.total,
      price_override_note: null,
      deposit_due: q.deposit_due,
      status: "pending",
      status_reason: null,
      source: "website",
      created_at: now,
      decided_at: null,
    });
    return { ok: true, booking: (await getBooking(id))! };
  });
}

/**
 * A booking keyed in by the owner (phone, walk-in, Facebook…). It goes through
 * the same conflict check and cannot be saved on top of a blocking booking or
 * a blackout. Past dates are allowed so the owner can record what happened.
 */
export async function createAdminBooking(
  input: {
    packageId: number;
    sel: WindowSelection;
    source: BookingSource;
    status: "pending" | "confirmed";
    priceOverride: number | null;
    priceOverrideNote: string | null;
  } & BookingDetails,
): Promise<CreateResult> {
  return tx(async () => {
    const pkg = await getPackage(input.packageId);
    if (!pkg) return { ok: false, message: "Package not found." };
    let window: BookingWindow;
    try {
      window = deriveWindow(pkg, input.sel);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    if (input.pax > pkg.max_pax) return { ok: false, message: unavailableMessage("too_many_guests", pkg) };
    const holder = findHolder(window, await venueContext());
    if (holder) {
      return { ok: false, message: `Not saved: that window is held by ${describeHolder(holder)}.`, holder };
    }
    const q = await priceFor(pkg, window, input.pax);
    const overridden = input.priceOverride != null;
    if (overridden && !input.priceOverrideNote) {
      return { ok: false, message: "Add a note explaining the price override." };
    }
    const total = overridden ? input.priceOverride! : q.total;
    const now = nowManila();
    const id = await insertBooking({
      code: await nextBookingCode(codePrefix(now)),
      package_id: pkg.id,
      kind: pkg.kind,
      occasion: input.occasion,
      guest_name: input.guest_name,
      mobile: input.mobile,
      email: input.email,
      pax: input.pax,
      requests: input.requests,
      start_at: window.start_at,
      end_at: window.end_at,
      units: window.units,
      subtotal: q.subtotal,
      extra_pax_total: q.extra_pax_total,
      total,
      price_override_note: overridden ? input.priceOverrideNote : null,
      deposit_due: depositFor(total, (await getSettings()).deposit_percent),
      status: input.status,
      status_reason: null,
      source: input.source,
      created_at: now,
      decided_at: input.status === "confirmed" ? now : null,
    });
    return { ok: true, booking: (await getBooking(id))! };
  });
}

export type ActionResult = { ok: true } | { ok: false; message: string; holder?: VenueHolder };

/**
 * Confirm a pending booking. Availability is re-checked inside the same
 * locked transaction as the status change, so two confirmations can
 * never both win the same window.
 */
export async function confirmBooking(id: number): Promise<ActionResult> {
  return tx(async () => {
    const booking = await getBooking(id);
    if (!booking) return { ok: false, message: "Booking not found." };
    if (booking.status !== "pending") {
      return { ok: false, message: `Only a pending booking can be confirmed (this one is ${booking.status}).` };
    }
    const holder = findHolder(booking, await venueContext(), booking.id);
    if (holder) {
      return {
        ok: false,
        message: `Cannot confirm ${booking.code}: the venue is already held by ${describeHolder(holder)}. Decline this request or offer another date.`,
        holder,
      };
    }
    await setBookingStatus(id, "confirmed", null, nowManila());
    return { ok: true };
  });
}

export const ALLOWED_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  pending: ["confirmed", "declined", "cancelled"],
  confirmed: ["ongoing", "cancelled"],
  ongoing: ["completed"],
  completed: [],
  declined: [],
  cancelled: [],
};

/** Move a booking along the allowed paths only. */
export async function changeStatus(id: number, to: BookingStatus, reason?: string | null): Promise<ActionResult> {
  if (to === "confirmed") return confirmBooking(id);
  return tx(async () => {
    const booking = await getBooking(id);
    if (!booking) return { ok: false, message: "Booking not found." };
    if (!ALLOWED_TRANSITIONS[booking.status].includes(to)) {
      return { ok: false, message: `A ${booking.status} booking cannot be moved to ${to}.` };
    }
    const needsReason = to === "declined" || to === "cancelled";
    if (needsReason && !reason?.trim()) return { ok: false, message: "Please give a reason." };
    await setBookingStatus(id, to, needsReason ? reason!.trim() : null, needsReason ? nowManila() : null);
    return { ok: true };
  });
}

export async function recordPayment(
  bookingId: number,
  p: { kind: PaymentKind; amount: number; method: PaymentMethod; ref: string | null; received_at: string },
): Promise<ActionResult> {
  return tx(async () => {
    const booking = await getBooking(bookingId);
    if (!booking) return { ok: false, message: "Booking not found." };
    if (booking.status === "declined" || booking.status === "cancelled") {
      return { ok: false, message: `Cannot record a payment on a ${booking.status} booking.` };
    }
    await insertPayment({ booking_id: bookingId, ...p });
    return { ok: true };
  });
}

/** A blackout cannot be saved over a booking that holds the venue. */
export async function createBlackout(input: {
  start_at: string;
  end_at: string;
  reason: string;
  source: BlackoutSource;
}): Promise<ActionResult> {
  return tx(async () => {
    if (input.end_at <= input.start_at) return { ok: false, message: "The end must be after the start." };
    const clash = (await listBlockingBookings()).find((b) => intervalsOverlap(input, b));
    if (clash) {
      const holder: VenueHolder = { type: "booking", booking: clash };
      return { ok: false, message: `Not saved: that time is held by ${describeHolder(holder)}.`, holder };
    }
    await insertBlackout(input);
    return { ok: true };
  });
}

export function balanceOf(b: Pick<BookingRow, "total" | "paid">): number {
  return b.total - b.paid;
}

/** Pending for more than 48 hours. Nothing is auto-deleted; this is only a flag. */
export function isExpiring(b: Pick<BookingRow, "status" | "created_at">, now: string = nowManila()): boolean {
  if (b.status !== "pending") return false;
  const [d, t] = now.split("T");
  const cutoff = `${addDays(d, -2)}T${t}`;
  return b.created_at <= cutoff;
}
