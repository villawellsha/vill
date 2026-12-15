import { afterEach, describe, expect, it, vi } from "vitest";
import { kpiAnswer } from "@/lib/suite-api";
import { DEMO_STAFF, demoRefusal, seedDemo } from "@/lib/suite-demo";
import { emptyDb } from "./helpers";
import { outbox, suiteEnv } from "./suite-helpers";

// SPEC-07 section 7 and SUITE-NOTES section 9: `npm run suite:demo`.

afterEach(() => vi.unstubAllEnvs());

describe("npm run suite:demo", () => {
  it("refuses production always, and a hosted database unless it is asked for on purpose", () => {
    expect(demoRefusal({})).toBeNull();
    expect(demoRefusal({ NODE_ENV: "development" })).toBeNull();
    expect(demoRefusal({ NODE_ENV: "production" })).toMatch(/production/);
    expect(demoRefusal({ NODE_ENV: "production", ALLOW_REMOTE_RESET: "1" })).toMatch(/production/);
    expect(demoRefusal({ NODE_ENV: "production", DATABASE_URL: "postgres://x", ALLOW_REMOTE_RESET: "1" })).toMatch(/production/);
    expect(demoRefusal({ DATABASE_URL: "postgres://user:secret@host/db" })).toMatch(/ALLOW_REMOTE_RESET=1/);
    expect(demoRefusal({ DATABASE_URL: "postgres://user:secret@host/db" })).not.toMatch(/secret|user:|@host/); // never prints the connection string
    expect(demoRefusal({ DATABASE_URL: "postgres://x", ALLOW_REMOTE_RESET: "1" })).toBeNull();
  });

  it("gives the sample bookings the codes and dates the inventory demo refers to", async () => {
    const db = await emptyDb();
    // Tue 15 Dec 2026, 10:00 AM Manila. Codes are "VW-" + year and month of creation + a sequence that restarts
    // each month, in the order the samples are made; worked by hand from the sample list in lib/seed.ts.
    const result = await seedDemo(db, new Date("2026-12-15T02:00:00Z"));
    expect(result).toMatchObject({ packages: 6, bookings: 18, blocks: 2 });
    const rows = await db.all<{ code: string; event_date: string; status: string }>("select code, event_date, status from bookings order by id");
    expect(rows.map((r) => r.code)).toEqual([
      "VW-2610-0001", "VW-2610-0002", "VW-2611-0001", "VW-2611-0002", "VW-2611-0003", "VW-2611-0004", "VW-2611-0005", "VW-2612-0001", "VW-2612-0002",
      "VW-2612-0003", "VW-2612-0004", "VW-2612-0005", "VW-2612-0006", "VW-2612-0007", "VW-2612-0008", "VW-2612-0009", "VW-2612-0010", "VW-2612-0011",
    ]);
    expect(rows[0]).toEqual({ code: "VW-2610-0001", event_date: "2026-11-15", status: "completed" });
    expect(rows[5]).toEqual({ code: "VW-2611-0004", event_date: "2026-12-06", status: "cancelled" });
    expect(rows[8]).toEqual({ code: "VW-2612-0002", event_date: "2026-12-15", status: "confirmed" });
    expect(rows[17]).toEqual({ code: "VW-2612-0011", event_date: "2027-01-29", status: "confirmed" });
  });

  it("puts HR's fictional staff on the staff bookings, and nobody on website bookings", async () => {
    const db = await emptyDb();
    await seedDemo(db, new Date("2026-12-15T02:00:00Z"));
    const rows = await db.all<{ source: string; staff_name: string | null }>("select source, staff_name from bookings order by id");
    const staff = rows.filter((r) => r.source === "staff");
    expect(staff).toHaveLength(6);
    for (const row of staff) expect(DEMO_STAFF).toContain(row.staff_name);
    expect(new Set(staff.map((r) => r.staff_name)).size).toBe(DEMO_STAFF.length);
    for (const row of rows.filter((r) => r.source === "online")) expect(row.staff_name).toBeNull();
    // As HR's staff list shows them: first name and the initial of the surname.
    for (const name of DEMO_STAFF) expect(name).toMatch(/^\p{L}[\p{L} ]* \p{Lu}\.$/u);
  });

  it("adds obviously fictional enquiries, so the dashboard's last completed week has all nine figures", async () => {
    const db = await emptyDb();
    const now = new Date("2026-12-15T02:00:00Z");
    await seedDemo(db, now);
    const enquiries = await db.all<{ name: string; mobile: string; status: string; booking_id: number | null }>("select name, mobile, status, booking_id from enquiries order by id");
    expect(enquiries.length).toBeGreaterThanOrEqual(4);
    expect(new Set(enquiries.map((e) => e.status))).toEqual(new Set(["new", "replied", "booked", "closed"]));
    for (const e of enquiries) {
      expect(e.name).toMatch(/Sample|Halimbawa|Demo|Pagsubok|Example|Placeholder/);
      expect(e.mobile).toMatch(/^0917 000 \d{4}$/);
    }
    expect(enquiries.filter((e) => e.status === "booked").every((e) => e.booking_id !== null)).toBe(true);
    const lastWeek = await kpiAnswer(db, "2026-12-07", now);
    expect(lastWeek?.complete).toBe(true);
    expect(Object.keys(lastWeek!.values).sort()).toEqual(
      ["bookings_held", "cancellations", "cash_collected", "confirmed", "enquiries", "overdue_balances", "reservations", "revenue", "weekend_slots_pct"],
    );
    expect(lastWeek!.values.enquiries).toBeGreaterThan(0);
    expect(lastWeek!.values.revenue).toBeGreaterThan(0);
  });

  it("starts with nothing waiting to be sent, even when the inventory address is set (its demo already has these bookings)", async () => {
    suiteEnv();
    const db = await emptyDb();
    await seedDemo(db, new Date("2026-12-15T02:00:00Z"));
    expect(await outbox(db)).toEqual([]);
  });
});
