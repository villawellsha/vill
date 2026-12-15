// Reads for the admin console.
import { addDays, manilaNow, manilaToday } from "./dates";
import type { Db } from "./db-core";
import { bookingMoney, isOverdue, type Money } from "./payments";
import type { Block, Booking, BookingStatus, Payment } from "./types";

export type BookingWithMoney = Booking & { money: Money; overdue: boolean; payments: Payment[] };

async function attachMoney(db: Db, bookings: Booking[], now: Date): Promise<BookingWithMoney[]> {
  if (bookings.length === 0) return [];
  const payments = await db.all<Payment>("select * from payments where booking_id = any(string_to_array($1, ',')::int[]) order by id", [bookings.map((b) => b.id).join(",")]);
  return bookings.map((b) => {
    const own = payments.filter((p) => p.booking_id === b.id);
    const money = bookingMoney(b, own);
    return { ...b, money, overdue: isOverdue(b, money, now), payments: own };
  });
}

export type BookingFilter = { status?: BookingStatus | ""; from?: string; to?: string; q?: string };

/** Soonest event first: upcoming bookings in date order, then past ones, most recent first. */
export async function listBookings(db: Db, filter: BookingFilter, now: Date = new Date()): Promise<BookingWithMoney[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (filter.status) add("status = ?", filter.status);
  if (filter.from) add("event_date >= ?", filter.from);
  if (filter.to) add("event_date <= ?", filter.to);
  if (filter.q) {
    const q = filter.q.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    params.push(`%${q}%`);
    const text = `$${params.length}`;
    let clause = `(lower(code) like ${text} or lower(customer_name) like ${text}`;
    if (digits.length >= 3) {
      params.push(`%${digits.replace(/^63/, "0")}%`);
      clause += ` or mobile like $${params.length}`;
    }
    where.push(clause + ")");
  }
  params.push(manilaToday(now));
  const today = `$${params.length}`;
  const rows = await db.all<Booking>(
    `select * from bookings ${where.length ? "where " + where.join(" and ") : ""}
      order by (event_date < ${today}), case when event_date < ${today} then null else start_at end asc, start_at desc, id
      limit 500`,
    params,
  );
  return attachMoney(db, rows, now);
}

export async function getBooking(db: Db, id: number, now: Date = new Date()): Promise<BookingWithMoney | undefined> {
  const row = await db.get<Booking>("select * from bookings where id = $1", [id]);
  return row ? (await attachMoney(db, [row], now))[0] : undefined;
}

export type WaitingPayment = Payment & { code: string; customer_name: string; start_at: string; package_snapshot: string };

export type Dashboard = {
  waiting: WaitingPayment[];
  today: BookingWithMoney[];
  tomorrow: BookingWithMoney[];
  overdue: BookingWithMoney[];
  verifiedThisMonth: number;
  damageHeld: number;
  counts: { bookings: number; packages: number };
};

export async function getDashboard(db: Db, now: Date = new Date()): Promise<Dashboard> {
  const today = manilaToday(now);
  const tomorrow = addDays(today, 1);
  const waiting = await db.all<WaitingPayment>(
    `select p.*, b.code, b.customer_name, b.start_at, b.package_snapshot
       from payments p join bookings b on b.id = p.booking_id
      where p.status = 'submitted' order by p.created_at, p.id`,
  );
  // Today's and tomorrow's, including overnight stays that are still in the house.
  const near = await attachMoney(
    db,
    await db.all<Booking>(
      "select * from bookings where status <> 'cancelled' and start_at <= $2 and end_at >= $1 order by start_at, id",
      [`${today} 00:00`, `${tomorrow} 23:59`],
    ),
    now,
  );
  const on = (date: string) => near.filter((b) => b.start_at.slice(0, 10) <= date && b.end_at.slice(0, 10) >= date);
  const active = await attachMoney(db, await db.all<Booking>("select * from bookings where status in ('pending','confirmed') order by start_at, id"), now);

  // Money verified this month (Manila): payments toward the price, less refunds.
  const monthStart = new Date(Date.parse(`${today.slice(0, 7)}-01T00:00:00Z`) - 8 * 3600000).toISOString();
  const verified = await db.all<Pick<Payment, "kind" | "amount">>(
    "select kind, amount from payments where status = 'verified' and verified_at >= $1 and verified_at <= $2",
    [monthStart, now.toISOString()],
  );
  const sum = (kinds: string[]) => verified.filter((p) => kinds.includes(p.kind)).reduce((t, p) => t + p.amount, 0);
  const counts = (await db.get<{ bookings: number; packages: number }>(
    "select (select count(*)::int from bookings) as bookings, (select count(*)::int from packages) as packages",
  ))!;
  return {
    waiting,
    today: on(today),
    tomorrow: on(tomorrow),
    overdue: active.filter((b) => b.overdue),
    verifiedThisMonth: sum(["deposit", "balance", "full"]) - sum(["refund"]),
    damageHeld: active.reduce((t, b) => t + b.money.damageHeld, 0),
    counts,
  };
}

// ── Calendar ──────────────────────────────────────────────────────────────

export type CalendarData = { bookings: Booking[]; blocks: Block[] };

/** Every booking (except cancelled) and block that touches a range of dates. */
export async function calendarRange(db: Db, fromDate: string, toDate: string): Promise<CalendarData> {
  const from = `${fromDate} 00:00`;
  const to = `${toDate} 23:59`;
  const bookings = await db.all<Booking>("select * from bookings where status <> 'cancelled' and start_at <= $2 and end_at >= $1 order by start_at, id", [from, to]);
  const blocks = await db.all<Block>("select * from blocks where start_at <= $2 and end_at >= $1 order by start_at, id", [from, to]);
  return { bookings, blocks };
}

export const touchesDate = (item: { start_at: string; end_at: string }, date: string) =>
  item.start_at.slice(0, 10) <= date && item.end_at >= `${date} 00:01`;

export { manilaNow };

// ── Staff view (SPEC-07 section 5) ────────────────────────────────────────

/** What the Staff role sees of a booking: no payment details and no contact details. */
export type NearBooking = {
  code: string;
  package: string;
  slot: string;
  start_at: string;
  end_at: string;
  guests: number;
  occasion: string | null;
  guest: string;
  note: string | null;
  status: BookingStatus;
};

/**
 * Today's and tomorrow's bookings for the Staff role, including overnight
 * stays still in the house. Built from a fixed list of columns: prices,
 * payments, mobile numbers and emails are never read.
 */
export async function nearBookings(db: Db, now: Date = new Date()): Promise<{ today: NearBooking[]; tomorrow: NearBooking[]; dates: { today: string; tomorrow: string } }> {
  const today = manilaToday(now);
  const tomorrow = addDays(today, 1);
  const rows = await db.all<NearBooking>(
    `select code, package_snapshot as package, slot_snapshot as slot, start_at, end_at, guests, occasion,
            customer_name as guest, notes as note, status
       from bookings
      where status <> 'cancelled' and start_at <= $2 and end_at >= $1
      order by start_at, id`,
    [`${today} 00:00`, `${tomorrow} 23:59`],
  );
  const on = (date: string) => rows.filter((b) => b.start_at.slice(0, 10) <= date && b.end_at.slice(0, 10) >= date);
  return { today: on(today), tomorrow: on(tomorrow), dates: { today, tomorrow } };
}
