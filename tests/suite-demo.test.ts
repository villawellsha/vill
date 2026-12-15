// SPEC-07 section 7 (this app's side): `npm run suite:demo` loads placeholder
// data that agrees with the other five demo databases.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { finishedPrompts } from "@/lib/bookings";
import { manilaDate } from "@/lib/dates";
import type { Db } from "@/lib/db-core";
import { seed } from "@/lib/seed";
import { checkLedger, lowStockCount } from "@/lib/stock";
import { DEMO_OWNER, DEMO_SHOP_ITEMS, DEMO_STAFF, demoBookings, demoRefusal } from "@/lib/suite-demo";
import { emptyDb, TODAY } from "./helpers";
import { SUITE_ENV } from "./suite-helpers";

let db: Db;
const saved = { ...process.env };

beforeAll(async () => {
  // Even with every link switched on, loading the demo must not queue anything for a neighbour.
  Object.assign(process.env, SUITE_ENV);
  db = await emptyDb();
  await seed(db, TODAY, { demo: true });
}, 120_000);
afterAll(() => {
  for (const key of Object.keys(SUITE_ENV)) delete process.env[key];
  Object.assign(process.env, saved);
});

describe("SPEC-07 section 7: demo data that agrees across apps", () => {
  it("refuses production always, and a hosted database unless ALLOW_REMOTE_RESET=1", () => {
    expect(demoRefusal({})).toBeNull();
    expect(demoRefusal({ NODE_ENV: "development" })).toBeNull();
    expect(demoRefusal({ NODE_ENV: "production" })).toMatch(/production/i);
    expect(demoRefusal({ NODE_ENV: "production", ALLOW_REMOTE_RESET: "1" })).toMatch(/production/i);
    expect(demoRefusal({ DATABASE_URL: "postgres://example" })).toMatch(/ALLOW_REMOTE_RESET/);
    expect(demoRefusal({ DATABASE_URL: "postgres://example", ALLOW_REMOTE_RESET: "1" })).toBeNull();
  });

  it("booking codes follow the booking system's own seed: month of creation and a sequence per month", () => {
    const bookings = demoBookings("2026-12-14");
    // First sample: event 30 days back, booked 15 days before that -> created 30 October 2026.
    expect(bookings[0]).toEqual({ code: "VW-2610-0001", date: "2026-11-14", start: "08:00", end: "14:00", ends_next_day: false, package: "Function Room A", guests: 45, status: "completed" });
    expect(bookings.map((b) => b.code).slice(0, 4)).toEqual(["VW-2610-0001", "VW-2610-0002", "VW-2611-0001", "VW-2611-0002"]);
    expect(new Set(bookings.map((b) => b.code)).size).toBe(bookings.length);
    expect(bookings.every((b) => /^VW-\d{4}-\d{4}$/.test(b.code))).toBe(true);
  });

  it("the names on movements are the fictional staff seeded in hr", async () => {
    const names = (await db.all<{ actor_name: string }>("select distinct actor_name from movements order by 1")).map((r) => r.actor_name);
    expect(names.length).toBeGreaterThanOrEqual(3);
    for (const name of names) expect([DEMO_OWNER, ...DEMO_STAFF]).toContain(name);
  });

  it("every booking a seeded use refers to exists, on the day of the use", async () => {
    const uses = await db.all<{ booking_code: string | null; ref_no: string | null; created_at: string }>("select booking_code, ref_no, created_at from movements where type = 'use' and ref_no like 'VW-%'");
    expect(uses.length).toBeGreaterThan(0);
    const refs = new Map((await db.all<{ code: string; date: string; status: string }>("select code, date, status from bookings_ref")).map((b) => [b.code, b]));
    for (const use of uses) {
      expect(use.booking_code).toBe(use.ref_no);
      expect(refs.get(use.booking_code!)).toMatchObject({ date: manilaDate(use.created_at), status: "completed" });
    }
    // One finished booking has nothing recorded yet, so the home-screen prompt has something to show.
    expect(await finishedPrompts(db)).toHaveLength(1);
  });

  it("three items are sold in the shop with the shop variants' SKUs and quantities, and nothing is queued", async () => {
    const linked = await db.all("select sku, qty / 1000 as quantity from items where sold_in_shop and active and kind = 'consumable' order by sku");
    expect(linked).toEqual(DEMO_SHOP_ITEMS.map((i) => ({ sku: i.sku, quantity: i.quantity })).sort((a, b) => a.sku.localeCompare(b.sku)));
    expect(linked).toHaveLength(3);
    expect(await db.all("select * from suite_outbox")).toEqual([]);
    expect(await db.all("select * from shop_shortfalls")).toEqual([]);
  });

  it("is still trustworthy: the ledger check passes and the same 6 items are low", async () => {
    expect(await checkLedger(db)).toEqual([]);
    expect(await lowStockCount(db)).toBe(6);
  });
});
