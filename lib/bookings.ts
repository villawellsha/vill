// Sections 4.3, 4.5 and 4.7: making a booking, its secret link, its code and its status.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { evaluateSlot, loadNearby, slotWindow } from "./availability";
import { formatSlotTimes, isDate, manilaNow, manilaToday } from "./dates";
import { insertId, RuleError, SlotTakenError, writeTx, type Db } from "./db-core";
import { linkEnquiryToBooking } from "./enquiries";
import { assertReferenceFree, normalizeReference } from "./payments";
import { depositFor, priceFor } from "./pricing";
import { nextStatus } from "./status";
import { queueBookingEvent } from "./suite-events";
import type { Booking, Package, Slot } from "./types";

export { nextStatus } from "./status";

export const BOOKING_CODE_PREFIX = "VW";

// ── The guest's secret link ───────────────────────────────────────────────

/** A random 32-byte token. Only its SHA-256 hash is ever stored; never log it. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Finds a booking by its secret token. The booking code, or anything else, finds nothing. */
export async function findBookingByToken(db: Db, token: string): Promise<Booking | undefined> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
  return db.get<Booking>("select * from bookings where token_hash = $1", [hashToken(token)]);
}

/** Makes a new guest link; the old one stops working. Returns the new token (show it once). */
export async function renewToken(db: Db, bookingId: number): Promise<string> {
  const token = newToken();
  const result = await writeTx(db, (t) => t.run("update bookings set token_hash = $1 where id = $2", [hashToken(token), bookingId]));
  if (result.rowCount === 0) throw new RuleError("That booking was not found.");
  return token;
}

// ── Making a booking ──────────────────────────────────────────────────────

const mobile = z
  .string({ message: "Enter your mobile number." })
  .transform((v) => v.replace(/[\s()-]/g, ""))
  .refine((v) => /^(09\d{9}|\+639\d{9})$/.test(v), "Enter a Philippine mobile number, like 0917 123 4567.")
  .transform((v) => v.replace(/^\+63/, "0"));

const optional = (max: number, label: string) =>
  z.string().trim().max(max, `${label} is too long.`).nullish().transform((v) => (v ? v : null));

const requestSchema = z.object({
  packageId: z.number({ message: "Choose a package." }).int("Choose a package."),
  slotId: z.number({ message: "Choose a time slot." }).int("Choose a time slot."),
  date: z.string({ message: "Choose a date." }).refine(isDate, "Choose a valid date."),
  guests: z.number({ message: "Enter the number of guests." }).int("The number of guests must be a whole number."),
  name: z.string({ message: "Enter your name." }).trim().min(1, "Enter your name.").max(120, "That name is too long."),
  mobile,
  email: z
    .string().trim().max(200, "That email is too long.").nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid email address, or leave it blank."),
  occasion: optional(80, "The occasion"),
  notes: optional(1000, "Your note"),
  idempotencyKey: z.string({ message: "Please reload the page and try again." }).min(8, "Please reload the page and try again.").max(100),
  source: z.enum(["online", "staff"]),
  paymentMethod: z.enum(["gcash", "cash"]).optional().default("gcash"),
  reference: z.string().nullish().transform((v) => v ?? ""),
  agree: z.boolean().optional().default(false),
  confirmNow: z.boolean().optional().default(false),
  /** Honeypot: people never see this field, so anything in it is a bot. */
  website: z.string().nullish(),
  /** Staff bookings: who took it (a display name from the HR staff list, or free text). */
  staffName: z.string().trim().max(80, "The staff name is too long.").nullish().transform((v) => (v ? v : null)),
  /** Staff bookings started from an enquiry (SPEC-07 section 6.1): the enquiry is linked to the booking. */
  enquiryId: z.number({ message: "That enquiry was not found." }).int("That enquiry was not found.").positive("That enquiry was not found.").nullish().transform((v) => v ?? null),
});

/** What the booking form sends. Prices and totals are not part of it: the server works them out. */
export type BookingRequest = z.input<typeof requestSchema>;

export type BookingResult = {
  id: number;
  code: string;
  /** The secret link token, returned once and never stored. Null when a repeat is too old to re-issue. */
  token: string | null;
  created: boolean;
  dropped?: boolean;
};

const REISSUE_MINUTES = 30;

/**
 * Creates a booking in one transaction that takes the write lock first and
 * re-checks availability inside it, so two guests can never get the same slot.
 */
export async function createBooking(db: Db, raw: BookingRequest, now: Date = new Date()): Promise<BookingResult> {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) throw new RuleError(parsed.error.issues[0].message);
  const input = parsed.data;
  if (input.website) return { id: 0, code: "", token: null, created: false, dropped: true };

  const staff = input.source === "staff";
  if (!staff && input.paymentMethod !== "gcash") throw new RuleError("Online bookings are reserved by GCash.");
  if (!staff && !input.agree) throw new RuleError("Please tick the box to agree to the house rules.");
  const reference = input.paymentMethod === "gcash" ? normalizeReference(input.reference) : null;

  return writeTx(db, async (t) => {
    // A second submit with the same key returns the booking it already made.
    const existing = await t.get<Booking>("select * from bookings where idempotency_key = $1", [input.idempotencyKey]);
    if (existing) {
      const recent = now.getTime() - Date.parse(existing.created_at) < REISSUE_MINUTES * 60000;
      let token: string | null = null;
      if (recent) {
        token = newToken();
        await t.run("update bookings set token_hash = $1 where id = $2", [hashToken(token), existing.id]);
      }
      return { id: existing.id, code: existing.code, token, created: false };
    }

    // 1. The package and slot, from the database.
    const pkg = await t.get<Package>("select * from packages where id = $1", [input.packageId]);
    const slot = await t.get<Slot>("select * from package_slots where id = $1", [input.slotId]);
    if (!pkg || !slot || slot.package_id !== pkg.id || !pkg.active || !slot.active) {
      throw new RuleError("That package or time slot is not offered at the moment. Please choose another.");
    }

    // 2. Availability, checked inside the transaction.
    const today = manilaToday(now);
    const nearby = await loadNearby(t, input.date, input.date);
    const check = evaluateSlot(pkg, slot, input.date, nearby, { today, staff });
    if (!check.available) {
      if (check.reason === "hall" || check.reason === "rooms" || check.reason === "block") {
        throw new SlotTakenError("Sorry, that slot was just taken. Please pick another date or time.");
      }
      throw new RuleError(check.message);
    }

    // 3. Price and deposit, from database values only.
    const total = priceFor(pkg, input.guests);
    const deposit = depositFor(total, nearby.settings, input.date, today);

    if (reference) await assertReferenceFree(t, reference);

    // 4. The booking, with name snapshots, and its first payment.
    const settled = staff && (input.confirmNow || input.paymentMethod === "cash");
    const window = slotWindow(slot, input.date);
    const stamp = now.toISOString();
    const code = await nextCode(t, now);
    const token = newToken();
    const id = await insertId(
      t,
      `insert into bookings (code, token_hash, package_id, slot_id, hall_id, rooms_needed, event_date, start_at, end_at,
         guests, occasion, customer_name, mobile, email, notes, package_snapshot, slot_snapshot,
         price_total, deposit_due, damage_deposit, status, source, idempotency_key, created_at, updated_at, staff_name)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $24, $25)`,
      [code, hashToken(token), pkg.id, slot.id, pkg.hall_id, pkg.rooms_needed, input.date, window.startAt, window.endAt,
        input.guests, input.occasion, input.name, input.mobile, input.email, input.notes, pkg.name,
        `${slot.label}, ${formatSlotTimes(slot.start_time, slot.end_time, slot.ends_next_day)}`,
        total, deposit.due, pkg.damage_deposit, settled ? "confirmed" : "pending", input.source, input.idempotencyKey, stamp,
        staff ? input.staffName : null],
    );
    await t.run(
      `insert into payments (booking_id, kind, amount, method, reference, status, created_at, verified_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, deposit.full ? "full" : "deposit", deposit.due, input.paymentMethod, reference, settled ? "verified" : "submitted", stamp, settled ? stamp : null],
    );
    if (staff && input.enquiryId !== null) await linkEnquiryToBooking(t, input.enquiryId, id, stamp);
    // The stockroom hears about a booking once it is confirmed (SPEC-07 section 6.2).
    if (settled) await queueBookingEvent(t, id, "booking.confirmed");
    return { id, code, token, created: true };
  });
}

/** "VW-2612-0001": prefix, year and month of creation in Manila, and a sequence that restarts each month. */
async function nextCode(db: Db, now: Date): Promise<string> {
  const ym = manilaToday(now);
  const prefix = `${BOOKING_CODE_PREFIX}-${ym.slice(2, 4)}${ym.slice(5, 7)}-`;
  const last = await db.get<{ code: string }>(
    "select code from bookings where code like $1 order by length(code) desc, code desc limit 1", [prefix + "%"]);
  const next = last ? Number(last.code.slice(prefix.length)) + 1 : 1;
  return prefix + String(next).padStart(4, "0");
}

// ── Status changes (4.5) ──────────────────────────────────────────────────

async function load(db: Db, id: number): Promise<Booking> {
  const booking = await db.get<Booking>("select * from bookings where id = $1", [id]);
  if (!booking) throw new RuleError("That booking was not found.");
  return booking;
}

/** Cancelling frees the hall and rooms at once. Payments are kept; staff record any refund or credit. */
export async function cancelBooking(db: Db, id: number, reason: string, now: Date = new Date()): Promise<void> {
  const why = String(reason ?? "").trim();
  if (!why) throw new RuleError("Give a reason for cancelling.");
  if (why.length > 300) throw new RuleError("The reason is too long.");
  await writeTx(db, async (t) => {
    const booking = await load(t, id);
    const to = nextStatus(booking.status, "cancel");
    await t.run("update bookings set status = $1, cancel_reason = $2, updated_at = $3, cancelled_at = $3 where id = $4", [to, why, now.toISOString(), id]);
    // The stockroom only ever heard about confirmed bookings.
    if (booking.status === "confirmed") await queueBookingEvent(t, id, "booking.cancelled");
  });
}

/** Allowed only once the event has started. */
export async function completeBooking(db: Db, id: number, now: Date = new Date()): Promise<void> {
  await writeTx(db, async (t) => {
    const booking = await load(t, id);
    const to = nextStatus(booking.status, "complete");
    if (manilaNow(now) < booking.start_at) throw new RuleError("A booking can be marked completed only once it has started.");
    await t.run("update bookings set status = $1, updated_at = $2 where id = $3", [to, now.toISOString(), id]);
    await queueBookingEvent(t, id, "booking.completed");
  });
}

/** Internal notes save without changing the status. */
export async function saveAdminNotes(db: Db, id: number, notes: string, now: Date = new Date()): Promise<void> {
  const text = String(notes ?? "").trim();
  if (text.length > 2000) throw new RuleError("The notes are too long.");
  const result = await writeTx(db, (t) => t.run("update bookings set admin_notes = $1, updated_at = $2 where id = $3", [text || null, now.toISOString(), id]));
  if (result.rowCount === 0) throw new RuleError("That booking was not found.");
}
