import { describe, expect, it } from "vitest";
import { findConflict } from "@/lib/availability";
import { addDays, daysBetween, manilaToday } from "@/lib/dates";
import { bookingMoney, isOverdue } from "@/lib/payments";
import { depositFor, priceFor } from "@/lib/pricing";
import { seed } from "@/lib/seed";
import { getSettings } from "@/lib/settings";
import type { Block, Booking, Package, Payment } from "@/lib/types";
import { emptyDb } from "./helpers";

// The seed is relative to the day it runs: try an ordinary day, a month end and a leap day.
describe.each(["2026-12-14T03:00:00Z", "2027-01-31T15:59:00Z", "2028-02-29T10:00:00Z"])("seed run at %s", (iso) => {
  it("makes 18 valid bookings and 2 blocks", async () => {
    const now = new Date(iso);
    const today = manilaToday(now);
    const db = await emptyDb();
    expect(await seed(db, now)).toEqual({ packages: 6, bookings: 18, blocks: 2 });
    const settings = await getSettings(db);
    const bookings = await db.all<Booking>("select * from bookings order by id");
    const payments = await db.all<Payment>("select * from payments order by id");
    const packages = await db.all<Package>("select * from packages");
    const blocks = await db.all<Block>("select * from blocks");

    // From 30 days back to 45 days ahead; every status, package and source.
    const offsets = bookings.map((b) => daysBetween(today, b.event_date));
    expect(Math.min(...offsets)).toBe(-30);
    expect(Math.max(...offsets)).toBe(45);
    expect(new Set(bookings.map((b) => b.status))).toEqual(new Set(["pending", "confirmed", "completed", "cancelled"]));
    expect(new Set(bookings.map((b) => b.package_id)).size).toBe(6);
    expect(new Set(bookings.map((b) => b.source))).toEqual(new Set(["online", "staff"]));
    expect(new Set(bookings.map((b) => b.code)).size).toBe(18);
    for (const b of bookings) expect(b.code).toMatch(/^VW-\d{4}-\d{4}$/);
    for (const b of bookings.filter((x) => x.status === "completed")) expect(b.event_date < today).toBe(true);

    // Payments in every state.
    expect(new Set(payments.map((p) => p.status))).toEqual(new Set(["submitted", "verified", "rejected"]));
    for (const kind of ["deposit", "balance", "damage_deposit", "damage_refund", "refund"]) {
      expect(payments.some((p) => p.kind === kind), kind).toBe(true);
    }
    const money = (b: Booking) => bookingMoney(b, payments.filter((p) => p.booking_id === b.id));
    expect(bookings.some((b) => b.status === "pending" && money(b).awaitingPrice > 0)).toBe(true); // deposit waiting
    expect(bookings.some((b) => b.status === "confirmed" && money(b).balance === 0)).toBe(true); // fully paid
    expect(bookings.some((b) => b.status === "confirmed" && isOverdue(b, money(b), now) && money(b).balance > 0)).toBe(true); // overdue balance
    const references = payments.filter((p) => p.reference && p.status !== "rejected").map((p) => p.reference);
    expect(new Set(references).size).toBe(references.length);

    // No two seeded bookings break 4.1, and none sits on a block.
    const active = bookings.filter((b) => b.status === "pending" || b.status === "confirmed" || b.status === "completed");
    for (const b of active) {
      const others = active.filter((o) => o.id !== b.id);
      const conflict = findConflict({ hallId: b.hall_id, rooms: b.rooms_needed, startAt: b.start_at, endAt: b.end_at }, others, blocks, settings);
      expect(conflict, b.code).toBeNull();
    }

    // All totals follow 4.2 (the deposit as of the day each was booked).
    for (const b of bookings) {
      const p = packages.find((x) => x.id === b.package_id)!;
      const total = priceFor(p, b.guests);
      expect(b.price_total, b.code).toBe(total);
      expect(b.deposit_due, b.code).toBe(depositFor(total, settings, b.event_date, manilaToday(new Date(b.created_at))).due);
      expect(b.damage_deposit).toBe(p.damage_deposit);
    }

    // One hall maintenance day and one whole-villa day.
    expect(blocks.filter((k) => k.hall_id !== null)).toHaveLength(1);
    expect(blocks.filter((k) => k.hall_id === null)).toHaveLength(1);
    expect(blocks[0].start_at.slice(0, 10)).toBe(addDays(today, 11));
  });
});
