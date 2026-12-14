import { beforeAll, describe, expect, it } from "vitest";
import type * as Svc from "@/lib/services/bookings";
import type * as BookingsRepo from "@/lib/repo/bookings";
import type * as PackagesRepo from "@/lib/repo/packages";
import type * as BlackoutsRepo from "@/lib/repo/blackouts";

// End-to-end rules against a freshly seeded in-memory database.
let svc: typeof Svc;
let bookings: typeof BookingsRepo;
let packages: typeof PackagesRepo;
let blackouts: typeof BlackoutsRepo;
let time: typeof import("@/lib/time");
let avail: typeof import("@/lib/availability");

beforeAll(async () => {
  process.env.DATABASE_PATH = ":memory:";
  svc = await import("@/lib/services/bookings");
  bookings = await import("@/lib/repo/bookings");
  packages = await import("@/lib/repo/packages");
  blackouts = await import("@/lib/repo/blackouts");
  time = await import("@/lib/time");
  avail = await import("@/lib/availability");
});

const details = { guest_name: "Test Guest", mobile: "+639184232041", email: null, occasion: "birthday", requests: "", pax: 10 };

describe("seeded bookings", () => {
  it("has 18 bookings in mixed statuses and sources", () => {
    const all = bookings.listBookings();
    expect(all).toHaveLength(18);
    expect(new Set(all.map((b) => b.status)).size).toBe(6);
    expect(new Set(all.map((b) => b.source)).size).toBe(6);
    expect(all.every((b) => /^VW-\d{4}-\d{4}$/.test(b.code))).toBe(true);
  });
  it("no two blocking bookings conflict, and none sits on a blackout", () => {
    const blocking = bookings.listBlockingBookings();
    expect(blocking.length).toBeGreaterThan(6);
    for (const a of blocking) {
      for (const b of blocking) if (a.id !== b.id) expect(avail.bookingsConflict(a, b, 2)).toBe(false);
      for (const k of blackouts.listBlackouts()) expect(avail.intervalsOverlap(a, k)).toBe(false);
    }
  });
  it("includes a same-day turnover that only fits because the gap equals the buffer", () => {
    const blocking = bookings.listBlockingBookings();
    const pair = blocking.some((a) => blocking.some((b) => a.id !== b.id && time.hoursBetween(a.end_at, b.start_at) === 2));
    expect(pair).toBe(true);
    // …and a confirmed stay followed by a confirmed event on its check-out day.
    const stayThenEvent = blocking.some((a) =>
      a.kind === "stay" && blocking.some((b) => b.kind === "event" && time.dateOf(b.start_at) === time.dateOf(a.end_at) && b.start_at > a.end_at),
    );
    expect(stayThenEvent).toBe(true);
  });
});

describe("confirming competing pending bookings", () => {
  it("confirms the first and blocks the second, naming the booking that holds the date", () => {
    const pending = bookings.listBookings({ status: "pending" });
    const [first, second] = pending.filter((a) => pending.some((b) => a.id !== b.id && time.dateOf(a.start_at) === time.dateOf(b.start_at)));
    expect(first && second).toBeTruthy();
    expect(svc.confirmBooking(first.id)).toEqual({ ok: true });
    const res = svc.confirmBooking(second.id);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.message).toContain(first.code);
      expect(res.holder).toMatchObject({ type: "booking", booking: { id: first.id } });
    }
    expect(bookings.getBooking(second.id)!.status).toBe("pending");
    // Decline is still offered and works.
    expect(svc.changeStatus(second.id, "declined", "Date taken").ok).toBe(true);
  });
});

describe("public availability", () => {
  it("hides packages on a blacked-out date and never offers one too small for the group", () => {
    const k = blackouts.listBlackouts().find((b) => b.source === "maintenance")!;
    const date = time.dateOf(k.start_at);
    const offered = svc.offersFor("event", { date }, 10).map((o) => o.pkg.slug);
    // Blackout is 08:00–17:00: every daytime package is hidden; the evening one (18:00) is not.
    expect(offered).toEqual(["evening-event"]);
    const free = time.addDays(date, 1);
    expect(svc.offersFor("event", { date: free }, 10).length).toBeGreaterThan(1);
    expect(svc.offersFor("event", { date: free }, 90).map((o) => o.pkg.slug)).toEqual(["whole-day-event"]);
    expect(svc.offersFor("event", { date: free }, 500)).toEqual([]);
    expect(svc.unavailableDates(packages.getPackageBySlug("day-event")!, time.monthOf(date))).toContain(date);
  });
  it("pending bookings do not block the public", () => {
    const p = bookings.listBookings({ status: "pending" })[0];
    const sel = p.kind === "stay" ? { checkIn: time.dateOf(p.start_at), checkOut: time.dateOf(p.end_at) } : { date: time.dateOf(p.start_at) };
    expect(svc.offersFor(p.kind, sel, 5).some((o) => o.pkg.id === p.package_id)).toBe(true);
  });
  it("creates a PENDING website booking with a server-computed price", () => {
    const date = time.addDays(time.todayManila(), 60);
    const res = svc.createPublicBooking({ packageSlug: "day-event", sel: { date }, ...details, pax: 60 });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const rate = [5, 6, 0].includes(time.weekday(date)) ? 18000 : 15000;
      expect(res.booking).toMatchObject({ status: "pending", source: "website", total: rate + 10 * 150, deposit_due: (rate + 1500) / 2 });
    }
  });
  it("refuses a past date and an oversized group", () => {
    expect(svc.createPublicBooking({ packageSlug: "day-event", sel: { date: time.addDays(time.todayManila(), -1) }, ...details }).ok).toBe(false);
    expect(svc.createPublicBooking({ packageSlug: "overnight-stay", sel: { checkIn: time.addDays(time.todayManila(), 70), checkOut: time.addDays(time.todayManila(), 71) }, ...details, pax: 26 }).ok).toBe(false);
  });
});

describe("admin bookings and blackouts use the same conflict check", () => {
  it("cannot save a manual booking or a blackout on top of a blocking booking", () => {
    const held = bookings.listBlockingBookings().find((b) => b.kind === "event" && b.start_at > time.nowManila())!;
    const res = svc.createAdminBooking({
      packageId: held.package_id, sel: { date: time.dateOf(held.start_at) }, source: "phone", status: "confirmed",
      priceOverride: null, priceOverrideNote: null, ...details,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toContain(held.code);
    // Not even as a pending manual booking.
    expect(svc.createAdminBooking({
      packageId: held.package_id, sel: { date: time.dateOf(held.start_at) }, source: "phone", status: "pending",
      priceOverride: null, priceOverrideNote: null, ...details,
    }).ok).toBe(false);
    const k = svc.createBlackout({ start_at: held.start_at, end_at: held.end_at, reason: "Test", source: "owner" });
    expect(k.ok).toBe(false);
    if (!k.ok) expect(k.message).toContain(held.code);
  });
  it("saves a manual booking with a price override and note on a free date", () => {
    const date = time.addDays(time.todayManila(), 80);
    const pkg = packages.getPackageBySlug("evening-event")!;
    const res = svc.createAdminBooking({
      packageId: pkg.id, sel: { date }, source: "walk_in", status: "confirmed", priceOverride: 9000,
      priceOverrideNote: "Returning guest", ...details,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.booking).toMatchObject({ total: 9000, deposit_due: 4500, price_override_note: "Returning guest", status: "confirmed" });
  });
});

describe("price snapshot", () => {
  it("editing a package rate does not change any existing booking's total", () => {
    const before = bookings.listBookings().map((b) => [b.id, b.subtotal, b.extra_pax_total, b.total, b.deposit_due]);
    for (const p of packages.listPackages()) {
      packages.updatePackage(p.id, { ...p, base_rate: p.base_rate * 2, weekend_rate: p.weekend_rate * 3, extra_pax_fee: 999 });
    }
    const after = bookings.listBookings().map((b) => [b.id, b.subtotal, b.extra_pax_total, b.total, b.deposit_due]);
    expect(after).toEqual(before);
  });
});

describe("status transitions", () => {
  it("only moves along the allowed paths", () => {
    const date = time.addDays(time.todayManila(), 90);
    const made = svc.createPublicBooking({ packageSlug: "corporate-half-day", sel: { date }, ...details });
    if (!made.ok) throw new Error(made.message);
    const id = made.booking.id;
    expect(svc.changeStatus(id, "ongoing").ok).toBe(false);
    expect(svc.changeStatus(id, "completed").ok).toBe(false);
    expect(svc.changeStatus(id, "declined", "").ok).toBe(false); // reason required
    expect(svc.changeStatus(id, "confirmed").ok).toBe(true);
    expect(svc.changeStatus(id, "declined", "x").ok).toBe(false);
    expect(svc.changeStatus(id, "pending").ok).toBe(false);
    expect(svc.changeStatus(id, "completed").ok).toBe(false);
    expect(svc.changeStatus(id, "ongoing").ok).toBe(true);
    expect(svc.changeStatus(id, "cancelled", "x").ok).toBe(false);
    expect(svc.changeStatus(id, "completed").ok).toBe(true);
    expect(svc.changeStatus(id, "cancelled", "x").ok).toBe(false);
    expect(bookings.getBooking(id)!.status).toBe("completed");
  });
  it("tracks balance as total minus payments", () => {
    const b = bookings.listBookings({ status: "confirmed" }).find((x) => x.paid === 0)!;
    expect(svc.recordPayment(b.id, { kind: "deposit", amount: b.deposit_due, method: "gcash", ref: "T1", received_at: time.nowManila() }).ok).toBe(true);
    const after = bookings.getBooking(b.id)!;
    expect(svc.balanceOf(after)).toBe(b.total - b.deposit_due);
  });
  it("flags pending bookings older than 48 hours as expiring", () => {
    const now = "2027-03-10T10:00";
    expect(svc.isExpiring({ status: "pending", created_at: "2027-03-08T10:00" }, now)).toBe(true);
    expect(svc.isExpiring({ status: "pending", created_at: "2027-03-08T10:01" }, now)).toBe(false);
    expect(svc.isExpiring({ status: "confirmed", created_at: "2027-03-01T10:00" }, now)).toBe(false);
  });
});
