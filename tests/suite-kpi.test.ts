import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelBooking, completeBooking } from "@/lib/bookings";
import type { Db } from "@/lib/db-core";
import { createEnquiry } from "@/lib/enquiries";
import { recordPayment, rejectPayment, verifyPayment } from "@/lib/payments";
import { kpiAnswer, summaryLine } from "@/lib/suite-api";
import { book, emptyDb, villaDb } from "./helpers";
import { signedRequest, stubFetch, suiteEnv } from "./suite-helpers";

// SPEC-07 section 6.4 (book's nine metrics) and section 8 test 12: every
// formula against figures worked by hand for one seeded week.
//
// The week: Monday 7 to Sunday 13 December 2026 (Manila). All times below are Manila time.

let db: Db;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ getDb: async () => db }));

/** A Manila wall-clock time as an instant. */
const at = (dateTime: string) => new Date(`${dateTime.replace(" ", "T")}:00+08:00`);
const first = async (bookingId: number) => (await db.get<{ id: number }>("select id from payments where booking_id = $1 order by id limit 1", [bookingId]))!.id;
const cash = (amount: number, kind: "balance" | "damage_deposit" | "damage_refund" | "refund" | "credit" | "deposit") => ({ kind, amount, method: "cash" as const });

/**
 * Eight bookings around the week. Prices: Function Room A ₱10,000 flat; Function Room B ₱6,000 flat;
 * Corporate ₱720 a guest; Overnight Room ₱1,500 for 2 + ₱500 each extra; Staycation 1 Room ₱400 a guest.
 * Deposit 50%, or everything when the date is within 2 days.
 */
async function seedWeek() {
  db = await villaDb();
  // A. Function Room A, Wed 9 Dec, booked and confirmed the week before. Balance and damage deposit paid
  //    Tue 8 Dec 3:00 PM, seven hours after they fell due (Tue 8:00 AM). Completed.
  const a = await book(db, "fra", "Day", "2026-12-09", { guests: 45 }, at("2026-11-30 10:00"));
  await verifyPayment(db, await first(a.id), at("2026-12-01 09:00"));
  await recordPayment(db, a.id, cash(5000, "balance"), at("2026-12-08 15:00"));
  await recordPayment(db, a.id, cash(5000, "damage_deposit"), at("2026-12-08 15:00"));
  await completeBooking(db, a.id, at("2026-12-10 09:00"));
  // B. Function Room B night, Sat 12 Dec, booked Mon 7 Dec, deposit ₱3,000 verified the same day.
  //    Balance ₱3,000 and damage deposit paid Thu 10 Dec, before they fell due (Fri 4:00 PM).
  const b = await book(db, "frb", "Night", "2026-12-12", { guests: 25 }, at("2026-12-07 09:00"));
  await verifyPayment(db, await first(b.id), at("2026-12-07 14:00"));
  await recordPayment(db, b.id, cash(3000, "balance"), at("2026-12-10 11:00"));
  await recordPayment(db, b.id, cash(5000, "damage_deposit"), at("2026-12-10 11:00"));
  // C. Corporate, Fri 11 Dec, 30 guests = ₱21,600, taken by staff Wed 9 Dec for cash: paid in full and
  //    confirmed at once. The damage deposit came in Fri 7:00 AM, after it fell due (Thu 8:00 AM).
  const c = await book(db, "corp", undefined, "2026-12-11", { guests: 30, source: "staff", paymentMethod: "cash" }, at("2026-12-09 10:00"));
  await recordPayment(db, c.id, cash(5000, "damage_deposit"), at("2026-12-11 07:00"));
  // D. Overnight Room, Sun 13 Dec, 3 guests = ₱2,000, booked Tue 8 Dec. Its deposit was never verified:
  //    still pending when the balance fell due (Sat 2:00 PM).
  await book(db, "room", undefined, "2026-12-13", { guests: 3 }, at("2026-12-08 13:00"));
  // E. Function Room A night, Sun 13 Dec, booked and confirmed the week before, cancelled Thu 10 Dec;
  //    its ₱5,000 deposit refunded Fri 11 Dec.
  const e = await book(db, "fra", "Night", "2026-12-13", { guests: 40 }, at("2026-12-02 10:00"));
  await verifyPayment(db, await first(e.id), at("2026-12-03 10:00"));
  await cancelBooking(db, e.id, "Guest asked to cancel.", at("2026-12-10 16:00"));
  await recordPayment(db, e.id, cash(5000, "refund"), at("2026-12-11 10:00"));
  // F. Staycation 1 Room, Mon 14 Dec (the week after), 12 guests = ₱4,800, booked Sat 12 Dec so all of it
  //    was due to reserve. Verified only on Mon 14 Dec: unpaid when it fell due (Sun 8:00 AM).
  const f = await book(db, "stay1", undefined, "2026-12-14", { guests: 12 }, at("2026-12-12 14:00"));
  await verifyPayment(db, await first(f.id), at("2026-12-14 09:00"));
  // G. Overnight Room, Sat 5 Dec (the week before), cash. In the week: a ₱500 credit and its ₱1,000
  //    damage deposit returned. Neither is cash collected.
  const g = await book(db, "room", undefined, "2026-12-05", { guests: 2, source: "staff", paymentMethod: "cash" }, at("2026-12-05 12:00"));
  await recordPayment(db, g.id, cash(1000, "damage_deposit"), at("2026-12-05 12:00"));
  await completeBooking(db, g.id, at("2026-12-06 13:00"));
  await recordPayment(db, g.id, cash(1000, "damage_refund"), at("2026-12-08 10:00"));
  await recordPayment(db, g.id, cash(500, "credit"), at("2026-12-09 10:00"));
  // H. Function Room B day, Fri 11 Dec, booked Mon 7 Dec; its payment was rejected Tue 8 Dec, which cancels it.
  const h = await book(db, "frb", "Day", "2026-12-11", {}, at("2026-12-07 16:00"));
  await rejectPayment(db, await first(h.id), at("2026-12-08 09:00"));
  // Enquiries: one the Sunday before, three in the week (the first and last minute of it count), one the Monday after.
  const enquiry = (name: string) => ({ name, mobile: "09170000000", occasion: "", preferred_date: null, guests: null, message: "" });
  await createEnquiry(db, enquiry("Before"), at("2026-12-06 23:59"));
  await createEnquiry(db, enquiry("First minute"), at("2026-12-07 00:00"));
  await createEnquiry(db, enquiry("Midweek"), at("2026-12-09 12:00"));
  await createEnquiry(db, enquiry("Last minute"), at("2026-12-13 23:59"));
  await createEnquiry(db, enquiry("After"), at("2026-12-14 00:00"));
}

beforeEach(() => {
  suiteEnv();
  stubFetch();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /api/suite/kpi: the week of 7 December 2026, worked by hand", () => {
  it("gives the nine figures for a completed week", async () => {
    await seedWeek();
    const answer = await kpiAnswer(db, "2026-12-07", at("2026-12-15 10:00"));
    expect(answer).toEqual({
      week: "2026-12-07",
      complete: true,
      values: {
        // Started in the week, confirmed or completed: A 10,000 + B 6,000 + C 21,600. (D pending, E cancelled, F next week.)
        revenue: 37600,
        // Verified in the week: A balance 5,000 + B deposit 3,000 + B balance 3,000 + C full 21,600 = 32,600,
        // less E's refund 5,000. Damage deposits, the damage refund and the credit are left out.
        cash_collected: 27600,
        enquiries: 3,
        // Created in the week: B, C, D, F, H.
        reservations: 5,
        // First payment verified in the week: B (Mon) and C (Wed). A and E were the week before, F the week after.
        confirmed: 2,
        // A, B, C.
        bookings_held: 3,
        // 8 active slots x Fri, Sat, Sun = 24. Booked: C (Fri, Corporate) and B (Sat, Function Room B night) = 2. 2 / 24 = 8.33…
        weekend_slots_pct: 8.3,
        // E (by staff, Thu) and H (payment rejected, Tue).
        cancellations: 2,
        // Passed 24 hours before the start with something unpaid: A (balance), C (damage deposit), D (never confirmed), F (paid late).
        overdue_balances: 4,
      },
    });
  });

  it("a week still running is marked incomplete, and counts only what has happened so far", async () => {
    await seedWeek();
    // Wed 9 Dec, 6:00 PM. (C's damage deposit falls due tomorrow; D and F later still.)
    const wednesday = await kpiAnswer(db, "2026-12-07", at("2026-12-09 18:00"));
    expect(wednesday?.complete).toBe(false);
    expect(wednesday?.values.overdue_balances).toBe(1); // only A's due time has passed
    // The last minute of Sunday is still the running week; the first minute of Monday completes it.
    expect((await kpiAnswer(db, "2026-12-07", at("2026-12-13 23:59")))?.complete).toBe(false);
    expect((await kpiAnswer(db, "2026-12-07", at("2026-12-14 00:00")))?.complete).toBe(true);
  });

  it("the week after has its own figures", async () => {
    await seedWeek();
    const next = await kpiAnswer(db, "2026-12-14", at("2026-12-15 10:00"));
    expect(next).toMatchObject({ week: "2026-12-14", complete: false });
    // F: ₱4,800, started and verified on Mon 14 Dec. One enquiry that Monday.
    expect(next?.values).toMatchObject({ revenue: 4800, cash_collected: 4800, confirmed: 1, bookings_held: 1, reservations: 0, enquiries: 1, cancellations: 0, weekend_slots_pct: 0 });
  });

  it("a figure that cannot be worked out is left out, never sent as zero", async () => {
    await seedWeek();
    await db.run("update package_slots set active = 0"); // no active weekend slots: the percentage has no meaning
    const answer = await kpiAnswer(db, "2026-12-07", at("2026-12-15 10:00"));
    expect(answer?.values).not.toHaveProperty("weekend_slots_pct");
    expect(Object.keys(answer!.values).sort()).toEqual(["bookings_held", "cancellations", "cash_collected", "confirmed", "enquiries", "overdue_balances", "reservations", "revenue"]);
    // An empty database: counts are real zeros, the percentage is absent.
    const empty = await kpiAnswer(await emptyDb(), "2026-12-07", at("2026-12-15 10:00"));
    expect(empty?.values).toEqual({ revenue: 0, cash_collected: 0, enquiries: 0, reservations: 0, confirmed: 0, bookings_held: 0, cancellations: 0, overdue_balances: 0 });
  });

  it("the week must be a Monday", async () => {
    db = await villaDb();
    for (const week of ["2026-12-08", "2026-12-13", "2026-13-01", "", "last week"]) expect(await kpiAnswer(db, week, at("2026-12-15 10:00")), week).toBeNull();
  });
});

describe("the routes, as the dashboard calls them", () => {
  it("kpi answers the dashboard in the contract's shape, refuses a week that is not a Monday, and refuses everyone else", async () => {
    await seedWeek();
    vi.useFakeTimers({ now: at("2026-12-15 10:00"), toFake: ["Date"] });
    const route = (await import("@/app/api/suite/kpi/route")).GET;
    const good = await route(await signedRequest("kpi", "GET", "/api/suite/kpi?week=2026-12-07"));
    expect(good.status).toBe(200);
    expect(good.headers.get("cache-control")).toBe("no-store");
    const body = await good.json();
    expect(Object.keys(body)).toEqual(["week", "complete", "values"]);
    expect(body).toMatchObject({ week: "2026-12-07", complete: true, values: { revenue: 37600, cash_collected: 27600 } });
    for (const value of Object.values(body.values)) expect(typeof value).toBe("number");
    for (const path of ["/api/suite/kpi?week=2026-12-08", "/api/suite/kpi", "/api/suite/kpi?week=x"]) {
      const bad = await route(await signedRequest("kpi", "GET", path));
      expect(bad.status, path).toBe(400);
      expect(await bad.json()).toEqual({ error: "bad_request" });
    }
    expect((await route(new Request("https://book.test/api/suite/kpi?week=2026-12-07"))).status).toBe(401);
    expect((await route(await signedRequest("site", "GET", "/api/suite/kpi?week=2026-12-07"))).status).toBe(401);
    expect((await route(await signedRequest("stock", "GET", "/api/suite/kpi?week=2026-12-07"))).status).toBe(401);
  });

  it("summary gives the launcher one short line", async () => {
    await seedWeek();
    // Waiting to be verified: D's deposit. New enquiries: 5.
    expect(await summaryLine(db)).toBe("1 payment to verify · 5 new enquiries");
    await db.run("update enquiries set status = 'closed'");
    expect(await summaryLine(db)).toBe("1 payment to verify");
    expect(await summaryLine(await emptyDb())).toBe("");
    db = await villaDb();
    await book(db, "fra", "Day", "2026-12-20", {}, at("2026-12-01 10:00"));
    await book(db, "frb", "Day", "2026-12-20", {}, at("2026-12-01 10:00"));
    const route = (await import("@/app/api/suite/summary/route")).GET;
    const response = await route(await signedRequest("kpi", "GET", "/api/suite/summary"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ line: "2 payments to verify" });
    expect((await route(new Request("https://book.test/api/suite/summary"))).status).toBe(401);
    expect((await route(await signedRequest("shop", "GET", "/api/suite/summary"))).status).toBe(401);
  });
});
