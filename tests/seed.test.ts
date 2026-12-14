import { describe, expect, it } from "vitest";
import { all, openDatabase } from "@/lib/db-core";
import { seed, SEED_WEEKS, seedRows } from "@/lib/seed";
import { isMonday } from "@/lib/kpi/weeks";

describe("seed", () => {
  it("loads 26 weeks ending at the last completed week before the day it runs", () => {
    const db = openDatabase(":memory:");
    const { weeks } = seed(db, "2026-12-14"); // a Monday: the week of 7 Dec is the last completed one
    expect(weeks).toHaveLength(SEED_WEEKS);
    expect(weeks[25]).toBe("2026-12-07");
    expect(weeks[0]).toBe("2026-06-15");
    expect(weeks.every(isMonday)).toBe(true);
    const stored = all<{ week_start: string }>(db, "SELECT DISTINCT week_start FROM entries ORDER BY week_start").map((r) => r.week_start);
    expect(stored).toEqual(weeks);
    // Run on a Sunday: the week in progress is not finished, so the seed stops one week earlier.
    expect(seed(openDatabase(":memory:"), "2026-12-13").weeks[25]).toBe("2026-11-30");
  });

  it("is identical every time", () => {
    expect(seedRows()).toEqual(seedRows());
    const dump = () => {
      const db = openDatabase(":memory:");
      seed(db, "2026-12-14");
      return all(db, "SELECT metric_id, week_start, value FROM entries ORDER BY metric_id, week_start");
    };
    expect(dump()).toEqual(dump());
  });

  it("keeps the funnel consistent and never writes a derived metric", () => {
    for (const row of seedRows()) {
      expect(row.confirmed!).toBeLessThanOrEqual(row.reservations!);
      expect(row.reservations!).toBeLessThanOrEqual(row.enquiries!);
    }
    const db = openDatabase(":memory:");
    seed(db, "2026-12-14");
    expect(all(db, "SELECT 1 FROM entries e JOIN metrics m ON m.id = e.metric_id WHERE m.kind = 'derived'")).toHaveLength(0);
  });

  it("has three notes, three revenue overrides and one gap", () => {
    const db = openDatabase(":memory:");
    seed(db, "2026-12-14");
    expect(all(db, "SELECT 1 FROM notes")).toHaveLength(3);
    expect(all(db, "SELECT 1 FROM targets_override")).toHaveLength(3);
    expect(all(db, "SELECT 1 FROM entries e JOIN metrics m ON m.id = e.metric_id WHERE m.key = 'weekend_slots_pct'")).toHaveLength(25);
  });

  it("fails loudly and writes nothing when a promise is broken", () => {
    const db = openDatabase(":memory:");
    // Sabotage: an entry that already exists makes the seed's insert collide.
    const id = (all<{ id: number }>(db, "SELECT id FROM metrics WHERE key = 'revenue'")[0]).id;
    db.prepare("INSERT INTO entries (metric_id, week_start, value, source, updated_at) VALUES (?, '2026-12-07', 1, 'manual', 'now')").run(id);
    expect(() => seed(db, "2026-12-14")).toThrow();
    expect(all(db, "SELECT 1 FROM entries")).toHaveLength(1);
  });
});
