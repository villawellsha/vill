// Section 4.1: the heart of the app.
//
// A booking occupies its hall (if any) and its rooms from start_at until
// end_at plus the preparation time: its busy window. Only pending and
// confirmed bookings count. Two windows overlap when each starts before the
// other ends; windows that only touch do not overlap.
import { addDays, addMinutes, daysBetween, isDate, monthDates } from "./dates";
import type { Db } from "./db-core";
import { getSettings } from "./settings";
import type { Block, Booking, Package, Settings, Slot } from "./types";

export type BusyBooking = Pick<Booking, "id" | "code" | "hall_id" | "rooms_needed" | "start_at" | "end_at">;
export type BlockSpan = Pick<Block, "id" | "hall_id" | "start_at" | "end_at" | "reason">;
export type Candidate = { hallId: number | null; rooms: number; startAt: string; endAt: string };
export type SpaceRules = Pick<Settings, "prepMinutes" | "guestRoomsTotal">;

export type Conflict =
  | { kind: "hall"; booking: BusyBooking }
  | { kind: "rooms"; at: string; inUse: number }
  | { kind: "block"; block: BlockSpan };

const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) => aStart < bEnd && bStart < aEnd;

/** When a slot on a date really starts and ends. */
export function slotWindow(slot: Pick<Slot, "start_time" | "end_time" | "ends_next_day">, date: string): { startAt: string; endAt: string } {
  return { startAt: `${date} ${slot.start_time}`, endAt: `${slot.ends_next_day ? addDays(date, 1) : date} ${slot.end_time}` };
}

/**
 * The first thing that stops a booking, or null when it fits.
 * `bookings` are the pending and confirmed bookings near the date (never the candidate itself).
 */
export function findConflict(c: Candidate, bookings: BusyBooking[], blocks: BlockSpan[], rules: SpaceRules): Conflict | null {
  const busyEnd = addMinutes(c.endAt, rules.prepMinutes);
  const others = bookings
    .map((b) => ({ b, start: b.start_at, busyEnd: addMinutes(b.end_at, rules.prepMinutes) }))
    .filter((o) => overlaps(c.startAt, busyEnd, o.start, o.busyEnd));

  // Rule 3, hall: no other booking of the same hall has an overlapping busy window.
  if (c.hallId !== null) {
    const clash = others.find((o) => o.b.hall_id === c.hallId);
    if (clash) return { kind: "hall", booking: clash.b };
  }

  // Rule 4, rooms: at every moment of this booking's busy window, rooms in use
  // plus this booking's rooms stay within the total. Rooms in use only rise
  // when another booking starts, so those moments (and our own start) are enough to check.
  if (c.rooms > 0) {
    const withRooms = others.filter((o) => o.b.rooms_needed > 0);
    const moments = [c.startAt, ...withRooms.map((o) => o.start).filter((s) => s > c.startAt)];
    for (const at of moments) {
      const inUse = withRooms.filter((o) => o.start <= at && at < o.busyEnd).reduce((sum, o) => sum + o.b.rooms_needed, 0);
      if (inUse + c.rooms > rules.guestRoomsTotal) return { kind: "rooms", at, inUse };
    }
  }

  // Rule 5, blocks: no block for this hall, or for the whole villa, overlaps start-to-end.
  const block = blocks.find((k) => (k.hall_id === null || k.hall_id === c.hallId) && overlaps(c.startAt, c.endAt, k.start_at, k.end_at));
  if (block) return { kind: "block", block };

  return null;
}

export type Reason = "date" | "past" | "far" | "inactive" | "hall" | "rooms" | "block";
export type SlotCheck = { available: true } | { available: false; reason: Reason; message: string };

export type Nearby = { settings: Settings; bookings: BusyBooking[]; blocks: BlockSpan[] };

/** Pending and confirmed bookings, and blocks, around a range of dates. */
export async function loadNearby(db: Db, fromDate: string, toDate: string): Promise<Nearby> {
  const settings = await getSettings(db);
  const margin = 2 + Math.ceil(settings.prepMinutes / 1440);
  const from = `${addDays(fromDate, -margin)} 00:00`;
  const to = `${addDays(toDate, margin)} 23:59`;
  const bookings = await db.all<BusyBooking>(
    `select id, code, hall_id, rooms_needed, start_at, end_at from bookings
      where status in ('pending','confirmed') and start_at <= $2 and end_at >= $1 order by start_at, id`,
    [from, to],
  );
  const blocks = await db.all<BlockSpan>(
    "select id, hall_id, start_at, end_at, reason from blocks where start_at <= $2 and end_at >= $1 order by start_at, id",
    [from, to],
  );
  return { settings, bookings, blocks };
}

export type CheckOptions = { today: string; staff?: boolean };

/** Rules 1 to 5 for one package slot on one date, against data already loaded. */
export function evaluateSlot(pkg: Package, slot: Slot, date: string, nearby: Nearby, options: CheckOptions): SlotCheck {
  if (!isDate(date)) return { available: false, reason: "date", message: "Choose a valid date." };
  if (!options.staff && date <= options.today) {
    return { available: false, reason: "past", message: "Online bookings open from tomorrow. For a booking today, please call us." };
  }
  if (daysBetween(options.today, date) > nearby.settings.maxDaysAhead) {
    return { available: false, reason: "far", message: `Bookings are open up to ${nearby.settings.maxDaysAhead} days ahead.` };
  }
  if (!pkg.active || !slot.active || slot.package_id !== pkg.id) {
    return { available: false, reason: "inactive", message: "That package or time slot is not offered at the moment." };
  }
  const window = slotWindow(slot, date);
  const conflict = findConflict({ hallId: pkg.hall_id, rooms: pkg.rooms_needed, ...window }, nearby.bookings, nearby.blocks, nearby.settings);
  if (!conflict) return { available: true };
  if (conflict.kind === "hall") return { available: false, reason: "hall", message: "The hall is already booked for that time." };
  if (conflict.kind === "rooms") return { available: false, reason: "rooms", message: "The guest rooms are already booked for that time." };
  return { available: false, reason: "block", message: "The villa is not available at that time." };
}

export async function checkSlot(db: Db, target: { pkg: Package; slot: Slot; date: string }, options: CheckOptions): Promise<SlotCheck> {
  if (!isDate(target.date)) return { available: false, reason: "date", message: "Choose a valid date." };
  return evaluateSlot(target.pkg, target.slot, target.date, await loadNearby(db, target.date, target.date), options);
}

// ── Calendar ──────────────────────────────────────────────────────────────

export type DayState = "open" | "some" | "full" | "closed";
export type SlotAvailability = { slot: Slot; available: boolean; reason: Reason | null };
export type PackageAvailability = { pkg: Package; slots: SlotAvailability[]; anyFree: boolean };
export type DayAvailability = { date: string; state: DayState; packages: PackageAvailability[] };

export type PackageWithSlots = { pkg: Package; slots: Slot[] };

/** Active packages with their active slots, in display order. Packages without a slot cannot be booked and are left out. */
export async function loadBookable(db: Db, packageId?: number): Promise<PackageWithSlots[]> {
  const packages = await db.all<Package>("select * from packages where active = 1 order by sort_order, id");
  const slots = await db.all<Slot>("select * from package_slots where active = 1 order by start_time, id");
  return packages
    .filter((p) => packageId === undefined || p.id === packageId)
    .map((pkg) => ({ pkg, slots: slots.filter((s) => s.package_id === pkg.id) }))
    .filter((p) => p.slots.length > 0);
}

function evaluateDay(date: string, bookable: PackageWithSlots[], nearby: Nearby, options: CheckOptions, single: boolean): DayAvailability {
  const packages = bookable.map(({ pkg, slots }) => {
    const checked = slots.map((slot) => {
      const result = evaluateSlot(pkg, slot, date, nearby, options);
      return { slot, available: result.available, reason: result.available ? null : result.reason };
    });
    return { pkg, slots: checked, anyFree: checked.some((s) => s.available) };
  });
  const all = packages.flatMap((p) => p.slots);
  let state: DayState;
  if (all.length === 0 || all.every((s) => s.reason === "past" || s.reason === "far" || s.reason === "date")) state = "closed";
  else if (single) state = all.every((s) => s.available) ? "open" : all.some((s) => s.available) ? "some" : "full";
  // Open: every active package has a free slot. Fully booked: none has.
  else state = packages.every((p) => p.anyFree) ? "open" : packages.some((p) => p.anyFree) ? "some" : "full";
  return { date, state, packages };
}

export type CalendarOptions = CheckOptions & { packageId?: number };

/** Every date of a month ("YYYY-MM") with its state and each package's slots. */
export async function monthAvailability(db: Db, month: string, options: CalendarOptions): Promise<Map<string, DayAvailability>> {
  const dates = monthDates(month);
  const bookable = await loadBookable(db, options.packageId);
  const nearby = await loadNearby(db, dates[0], dates[dates.length - 1]);
  const out = new Map<string, DayAvailability>();
  for (const date of dates) out.set(date, evaluateDay(date, bookable, nearby, options, options.packageId !== undefined));
  return out;
}

export async function dayAvailability(db: Db, date: string, options: CalendarOptions): Promise<DayAvailability> {
  const bookable = await loadBookable(db, options.packageId);
  const nearby = await loadNearby(db, date, date);
  return evaluateDay(date, bookable, nearby, options, options.packageId !== undefined);
}
