// `npm run suite:demo` (SPEC-07 section 7, SUITE-NOTES section 9).
import { describe, expect, it } from "vitest";
import { getSetting } from "@/lib/db-core";
import { demoRefusal, lastCompletedWeek, loadSuiteDemo } from "@/lib/suite-demo";
import { testDb } from "./helpers";

describe("suite demo data", () => {
  it("never runs in production, and touches a hosted database only when told to", () => {
    expect(demoRefusal({})).toBeNull();
    expect(demoRefusal({ NODE_ENV: "development" })).toBeNull();
    expect(demoRefusal({ NODE_ENV: "production" })).toMatch(/production/);
    expect(demoRefusal({ NODE_ENV: "production", ALLOW_REMOTE_RESET: "1" })).toMatch(/production/);
    expect(demoRefusal({ NODE_ENV: "production", DATABASE_URL: "postgres://x", ALLOW_REMOTE_RESET: "1" })).toMatch(/production/);
    const hosted = demoRefusal({ DATABASE_URL: "postgres://user:secret@host/db" });
    expect(hosted).toMatch(/DATABASE_URL is set/);
    expect(hosted).not.toContain("secret");
    expect(demoRefusal({ DATABASE_URL: "postgres://x", ALLOW_REMOTE_RESET: "0" })).not.toBeNull();
    expect(demoRefusal({ DATABASE_URL: "postgres://x", ALLOW_REMOTE_RESET: "1" })).toBeNull();
  });

  it("finds the last completed week", () => {
    expect(lastCompletedWeek("2026-12-15")).toBe("2026-12-07"); // a Tuesday
    expect(lastCompletedWeek("2026-12-14")).toBe("2026-12-07"); // a Monday
    expect(lastCompletedWeek("2026-12-13")).toBe("2026-11-30"); // a Sunday: its own week is not over
  });

  it("loads the fictional staff the other apps use, with a last completed week the dashboard can fill", async () => {
    const db = await testDb();
    const demo = await loadSuiteDemo(db, "hr", "2026-12-15");
    expect(await getSetting(db, "company_name")).toBe("Villa Wellsha Events and Staycation");
    // These are the names the stock and booking demos put on movements and staff bookings.
    expect(demo.staff.map((s) => `${s.employee_no} ${s.display_name}`)).toEqual([
      "EMP-0001 Maria Clara S.",
      "EMP-0002 Jose R.",
      "EMP-0003 Ana D.",
      "EMP-0004 Juan Miguel G.",
      "EMP-0005 Liza B.",
      "EMP-0006 Ramon V.",
      "EMP-0007 Carmela M.",
      "EMP-0008 Paolo A.",
      "EMP-0009 Josefina R.",
      "EMP-0010 Niño P.",
      "EMP-0011 Grace T.",
    ]);
    expect(demo.summary).toBe("2 leave requests waiting");
    expect(demo.week.week).toBe("2026-12-07");
    expect(demo.week.complete).toBe(true);
    expect(demo.week.values.attendance_pct).toBeGreaterThan(50);
    expect(demo.week.values.attendance_pct).toBeLessThanOrEqual(100);
    expect(demo.week.values.late_count).toBeGreaterThanOrEqual(0);
    // Running it again gives the same answer: nothing piles up.
    expect(await loadSuiteDemo(db, "hr", "2026-12-15")).toEqual(demo);
  });
});
