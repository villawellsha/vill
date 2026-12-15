// What the booking system answers to its neighbours (SPEC-07 sections 6.1 and
// 6.4). Pure functions over the database; the route files under
// app/api/suite/ add the signature check. Every answer is built from an
// explicit list of fields: nothing about a guest or a payment is ever in one.
import { dayAvailability } from "./availability";
import { listPackages } from "./catalog";
import { addDays, addMinutes, isDate, manilaToDate, manilaToday, weekday } from "./dates";
import type { Db } from "./db-core";
import { bookingMoney } from "./payments";
import { priceLabel } from "./pricing";
import type { Booking, Payment } from "./types";

/** The public address of this app, for the links to book. No trailing slash. */
export function publicBase(requestUrl: string): string {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL || process.env.SUITE_URL_BOOK || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\//.test(configured)) return configured;
  return new URL(requestUrl).origin;
}

export type SuitePackage = {
  code: string;
  name: string;
  group: "celebrate" | "stay";
  summary: string;
  inclusions: string[];
  min_guests: number;
  max_guests: number;
  price_text: string;
  slots: { label: string; start: string; end: string; ends_next_day: boolean }[];
  book_url: string;
};

/** GET /api/suite/packages: the active packages with their active slots, in display order. */
export async function packagesAnswer(db: Db, base: string): Promise<{ packages: SuitePackage[] }> {
  const packages = await listPackages(db, { activeOnly: true });
  return {
    packages: packages.map((p) => ({
      code: p.code,
      name: p.name,
      group: p.group_name,
      summary: p.summary,
      inclusions: p.inclusionList,
      min_guests: p.min_guests,
      max_guests: p.max_guests,
      price_text: priceLabel(p),
      slots: p.slots.map((s) => ({ label: s.label, start: s.start_time, end: s.end_time, ends_next_day: s.ends_next_day === 1 })),
      book_url: `${base}/book?package=${encodeURIComponent(p.code)}`,
    })),
  };
}

export type SuiteAvailability = { date: string; packages: { code: string; name: string; available: boolean; book_url: string }[] };

/**
 * GET /api/suite/availability?date=: each active package as available or
 * taken on one date, by the same rules a guest booking online meets (so today,
 * past dates and dates too far ahead are all "taken"). Null for a date that is
 * not a date.
 */
export async function availabilityAnswer(db: Db, date: string, base: string, now: Date = new Date()): Promise<SuiteAvailability | null> {
  if (!isDate(date)) return null;
  const packages = await listPackages(db, { activeOnly: true });
  const day = await dayAvailability(db, date, { today: manilaToday(now) });
  const free = new Map(day.packages.map((p) => [p.pkg.id, p.anyFree]));
  return {
    date,
    packages: packages.map((p) => ({
      code: p.code,
      name: p.name,
      // A package with no active time slot cannot be booked on any date.
      available: free.get(p.id) === true,
      book_url: `${base}/book?package=${encodeURIComponent(p.code)}&date=${date}`,
    })),
  };
}

// ── GET /api/suite/summary: one short line for the launcher's tile ────────

export async function summaryLine(db: Db): Promise<string> {
  const row = await db.get<{ payments: number; enquiries: number }>(
    `select (select count(*)::int from payments where status = 'submitted') as payments,
            (select count(*)::int from enquiries where status = 'new') as enquiries`,
  );
  const parts: string[] = [];
  if (row && row.payments > 0) parts.push(`${row.payments} payment${row.payments === 1 ? "" : "s"} to verify`);
  if (row && row.enquiries > 0) parts.push(`${row.enquiries} new enquir${row.enquiries === 1 ? "y" : "ies"}`);
  return parts.join(" · ");
}

// ── GET /api/suite/kpi?week=: the nine booking figures (section 6.4) ──────

export type KpiValues = Partial<Record<
  "revenue" | "cash_collected" | "enquiries" | "reservations" | "confirmed" | "bookings_held" | "weekend_slots_pct" | "cancellations" | "overdue_balances",
  number
>>;

export type KpiAnswer = { week: string; complete: boolean; values: KpiValues };

type DueRow = Pick<Booking, "id" | "status" | "start_at" | "price_total" | "damage_deposit" | "created_at" | "updated_at" | "cancelled_at">;

/**
 * The week runs Monday 00:00 to Sunday 23:59, Manila time. Null when `week`
 * is not a Monday. Money is whole pesos. How each figure is counted:
 *
 *   revenue            price_total of bookings that start in the week, confirmed or completed
 *   cash_collected     deposit, balance and full payments verified in the week, less refunds verified in the
 *                      week; damage deposits, their return and credits are not cash for the stay
 *   enquiries          enquiries received in the week
 *   reservations       bookings created in the week, whatever became of them
 *   confirmed          bookings whose first payment toward the price was verified in the week
 *   bookings_held      bookings that start in the week, confirmed or completed
 *   weekend_slots_pct  Friday-to-Sunday slots with a confirmed or completed booking, out of the active slots
 *                      of active packages x 3 days, x 100, one decimal. Left out when there are no active slots
 *   cancellations      bookings cancelled in the week (by staff, or by a rejected first payment)
 *   overdue_balances   bookings whose "24 hours before the start" fell in the week and has passed, that existed
 *                      and were not cancelled at that moment, with a balance or a damage deposit then unpaid
 */
export async function kpiAnswer(db: Db, week: string, now: Date = new Date()): Promise<KpiAnswer | null> {
  if (!isDate(week) || weekday(week) !== 1) return null;
  const sunday = addDays(week, 6);
  // Booking times are Manila wall-clock text; created/verified/cancelled times are UTC ISO text.
  const startFrom = `${week} 00:00`;
  const startTo = `${sunday} 23:59`;
  const from = manilaToDate(startFrom).toISOString();
  const to = manilaToDate(`${addDays(week, 7)} 00:00`).toISOString();
  const values: KpiValues = {};

  const held = (await db.get<{ total: number; n: number }>(
    "select coalesce(sum(price_total), 0)::int as total, count(*)::int as n from bookings where start_at >= $1 and start_at <= $2 and status in ('confirmed','completed')",
    [startFrom, startTo],
  ))!;
  values.revenue = held.total;

  const cash = (await db.get<{ paid: number; refunded: number }>(
    `select coalesce(sum(amount) filter (where kind in ('deposit','balance','full')), 0)::int as paid,
            coalesce(sum(amount) filter (where kind = 'refund'), 0)::int as refunded
       from payments where status = 'verified' and verified_at >= $1 and verified_at < $2`,
    [from, to],
  ))!;
  values.cash_collected = cash.paid - cash.refunded;

  const count = async (sql: string, params: unknown[]) => (await db.get<{ n: number }>(sql, params))?.n ?? 0;
  values.enquiries = await count("select count(*)::int as n from enquiries where created_at >= $1 and created_at < $2", [from, to]);
  values.reservations = await count("select count(*)::int as n from bookings where created_at >= $1 and created_at < $2", [from, to]);
  values.confirmed = await count(
    `select count(*)::int as n from (
       select booking_id, min(verified_at) as first_verified from payments
        where status = 'verified' and kind in ('deposit','balance','full') group by booking_id
     ) f where first_verified >= $1 and first_verified < $2`,
    [from, to],
  );
  values.bookings_held = held.n;

  const activeSlots = await count("select count(*)::int as n from package_slots s join packages p on p.id = s.package_id where s.active = 1 and p.active = 1", []);
  if (activeSlots > 0) {
    const booked = await count(
      `select count(*)::int as n from (
         select distinct b.slot_id, b.event_date from bookings b
           join package_slots s on s.id = b.slot_id join packages p on p.id = s.package_id
          where b.event_date >= $1 and b.event_date <= $2 and b.status in ('confirmed','completed') and s.active = 1 and p.active = 1
       ) x`,
      [addDays(week, 4), sunday],
    );
    values.weekend_slots_pct = Math.round((booked / (activeSlots * 3)) * 1000) / 10;
  }

  values.cancellations = await count(
    "select count(*)::int as n from bookings where status = 'cancelled' and coalesce(cancelled_at, updated_at) >= $1 and coalesce(cancelled_at, updated_at) < $2",
    [from, to],
  );

  // Due 24 hours before the start, so the bookings concerned start one day later than the week.
  const due = await db.all<DueRow>(
    "select id, status, start_at, price_total, damage_deposit, created_at, updated_at, cancelled_at from bookings where start_at >= $1 and start_at <= $2 order by id",
    [addMinutes(startFrom, 24 * 60), addMinutes(startTo, 24 * 60)],
  );
  let overdue = 0;
  if (due.length > 0) {
    const payments = await db.all<Pick<Payment, "booking_id" | "kind" | "amount" | "status" | "verified_at">>(
      "select booking_id, kind, amount, status, verified_at from payments where status = 'verified' and booking_id = any(string_to_array($1, ',')::int[])",
      [due.map((b) => b.id).join(",")],
    );
    const nowIso = now.toISOString();
    for (const b of due) {
      const dueIso = manilaToDate(addMinutes(b.start_at, -24 * 60)).toISOString();
      if (dueIso >= nowIso) continue; // has not passed yet
      if (b.created_at > dueIso) continue; // booked inside the last 24 hours: it never passed that moment
      if (b.status === "cancelled" && (b.cancelled_at ?? b.updated_at) <= dueIso) continue;
      const paidByThen = payments.filter((p) => p.booking_id === b.id && p.verified_at !== null && p.verified_at <= dueIso);
      const money = bookingMoney(b, paidByThen);
      if (money.balance > 0 || money.damageDue > 0) overdue += 1;
    }
  }
  values.overdue_balances = overdue;

  return { week, complete: manilaToday(now) > sunday, values };
}
