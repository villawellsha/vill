// The booking link (SPEC-07 6.2): a small copy of what the booking system
// says about its bookings (code, date, times, package name, guest count,
// status: nothing about the guest), the Use form's picker, the prompt when a
// booking finishes, and what was used for a booking.
import { addDays, isDate } from "./dates";
import { transaction, type Db } from "./db-core";
import { valueCentavos } from "./qty";
import { SuiteReject } from "./suite/types";
import type { Actor } from "./types";

export const BOOKING_EVENTS = ["booking.confirmed", "booking.changed", "booking.cancelled", "booking.completed"] as const;
export type BookingEvent = (typeof BOOKING_EVENTS)[number];
type Status = "confirmed" | "cancelled" | "completed";

const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const TIME = /^\d{2}:\d{2}$/;

/**
 * Records one booking event. Only the fields listed in SUITE-CONTRACT are read;
 * anything else in the payload is ignored and never stored. Throws SuiteReject
 * (the sender gets 422 and does not retry) for a payload that cannot be understood.
 */
export async function applyBookingEvent(db: Db, type: BookingEvent, payload: unknown, at: string = new Date().toISOString()): Promise<void> {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const code = typeof p.code === "string" ? p.code.trim() : "";
  if (!CODE.test(code)) throw new SuiteReject("The booking event has no usable booking code.");
  if (typeof p.date !== "string" || !isDate(p.date)) throw new SuiteReject(`Booking ${code}: the date is missing or not YYYY-MM-DD.`);
  const time = (value: unknown) => (typeof value === "string" && TIME.test(value) ? value : "");
  const guests = typeof p.guests === "number" && Number.isInteger(p.guests) && p.guests >= 0 && p.guests < 100000 ? p.guests : null;
  const stated = p.status === "confirmed" || p.status === "cancelled" || p.status === "completed" ? (p.status as Status) : null;
  const status: Status =
    type === "booking.confirmed" ? "confirmed" : type === "booking.cancelled" ? "cancelled" : type === "booking.completed" ? "completed" : stated ?? "confirmed";
  await transaction(db, async (t) => {
    await t.run(
      `insert into bookings_ref (code, date, start_time, end_time, ends_next_day, package, guests, status, updated_at, completed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, case when $8 = 'completed' then $9 else null end)
       on conflict (code) do update set
         date = excluded.date, start_time = excluded.start_time, end_time = excluded.end_time, ends_next_day = excluded.ends_next_day,
         package = excluded.package, guests = excluded.guests, status = excluded.status, updated_at = excluded.updated_at,
         completed_at = case when excluded.status = 'completed' then coalesce(bookings_ref.completed_at, excluded.updated_at) else null end`,
      [code, p.date, time(p.start), time(p.end), p.ends_next_day === true, typeof p.package === "string" ? p.package.trim().slice(0, 120) : "", guests, status, at],
    );
  });
}

export type BookingOption = { code: string; date: string; start: string; package: string; status: string };

/** For the Use form: bookings from 3 days back to 7 days ahead, soonest first, cancelled ones left out. */
export async function pickerBookings(db: Db, today: string): Promise<BookingOption[]> {
  return db.all<BookingOption>(
    `select code, date, start_time as start, package, status from bookings_ref
      where date >= $1 and date <= $2 and status <> 'cancelled' order by date, start_time, code`,
    [addDays(today, -3), addDays(today, 7)],
  );
}

export type FinishedPrompt = { code: string; date: string; package: string };

/** Completed bookings nobody has recorded supplies for yet: "VW-… finished: record what was used." */
export async function finishedPrompts(db: Db): Promise<FinishedPrompt[]> {
  return db.all<FinishedPrompt>(
    `select b.code, b.date, b.package from bookings_ref b
      where b.status = 'completed' and b.prompt_dismissed_at is null
        and not exists (select 1 from movements m where m.booking_code = b.code and m.type = 'use')
      order by b.date, b.code limit 20`,
  );
}

/** Anyone signed in may dismiss a prompt (nothing was used, or it was recorded another way). */
export async function dismissPrompt(db: Db, actor: Actor, code: string, at: string = new Date().toISOString()): Promise<void> {
  await transaction(db, (t) =>
    t.run("update bookings_ref set prompt_dismissed_at = $1, prompt_dismissed_by = $2 where code = $3 and prompt_dismissed_at is null", [at, actor.name, code]),
  );
}

export type BookingCost = { code: string; value_centavos: number; movements: number; url: string };

/**
 * What was used for each booking, for the booking system (owner-level figures;
 * the endpoint is signed and answers `book` only). Codes we have never heard of are left out.
 */
export async function bookingCosts(db: Db, codes: string[], baseUrl: string): Promise<BookingCost[]> {
  const wanted = [...new Set(codes.map((c) => c.trim()).filter((c) => CODE.test(c)))];
  if (wanted.length === 0) return [];
  const known = await db.all<{ code: string }>("select code from bookings_ref where code = any($1::text[]) order by code", [wanted]);
  const uses = await db.all<{ booking_code: string; qty_delta: number; unit_cost: number | null }>(
    "select booking_code, qty_delta, unit_cost from movements where type = 'use' and booking_code = any($1::text[])",
    [known.map((k) => k.code)],
  );
  return known.map(({ code }) => {
    const mine = uses.filter((u) => u.booking_code === code);
    return {
      code,
      value_centavos: mine.reduce((sum, u) => sum + valueCentavos(Math.abs(u.qty_delta), u.unit_cost ?? 0), 0),
      movements: mine.length,
      url: `${baseUrl}/movements?booking=${encodeURIComponent(code)}`,
    };
  });
}

/** Owner-level total for the movements page when it is narrowed to one booking. */
export async function bookingRef(db: Db, code: string): Promise<{ code: string; date: string; package: string; status: string } | undefined> {
  return db.get("select code, date, package, status from bookings_ref where code = $1", [code]);
}
