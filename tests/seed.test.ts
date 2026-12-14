import { describe, expect, it } from "vitest";
import { seed, SEED_WEEKS, seedRows } from "@/lib/seed";
import { isMonday } from "@/lib/kpi/weeks";
import { freshDb, metricId } from "./helpers";

describe("seed", () => {
  it("loads 26 weeks ending at the last completed week before the day it runs", async () => {
    const db = await freshDb();
    const { weeks } = await seed(db, "2026-12-14"); // a Monday: the week of 7 Dec is the last completed one
    expect(weeks).toHaveLength(SEED_WEEKS);
    expect(weeks[25]).toBe("2026-12-07");
    expect(weeks[0]).toBe("2026-06-15");
    expect(weeks.every(isMonday)).toBe(true);
    const stored = (await db.all<{ week_start: string }>("select distinct week_start from entries order by week_start")).map((r) => r.week_start);
    expect(stored).toEqual(weeks);
    // Run on a Sunday: the week in progress is not finished, so the seed stops one week earlier.
    expect((await seed(await freshDb(), "2026-12-13")).weeks[25]).toBe("2026-11-30");
  });

  it("is identical every time", async () => {
    expect(seedRows()).toEqual(seedRows());
    const dump = async () => {
      const db = await freshDb();
      await seed(db, "2026-12-14");
      return db.all("select m.key, e.week_start, e.value from entries e join metrics m on m.id = e.metric_id order by m.key, e.week_start");
    };
    expect(await dump()).toEqual(await dump());
  });

  it("keeps the funnel consistent and never writes a derived metric", async () => {
    for (const row of seedRows()) {
      expect(row.confirmed!).toBeLessThanOrEqual(row.reservations!);
      expect(row.reservations!).toBeLessThanOrEqual(row.enquiries!);
    }
    const db = await freshDb();
    await seed(db, "2026-12-14");
    expect(await db.all("select 1 from entries e join metrics m on m.id = e.metric_id where m.kind = 'derived'")).toHaveLength(0);
  });

  it("has three notes, three revenue overrides and one gap", async () => {
    const db = await freshDb();
    await seed(db, "2026-12-14");
    expect(await db.all("select 1 from notes")).toHaveLength(3);
    expect(await db.all("select 1 from targets_override")).toHaveLength(3);
    expect(await db.all("select 1 from entries e join metrics m on m.id = e.metric_id where m.key = 'weekend_slots_pct'")).toHaveLength(25);
  });

  it("fails loudly and writes nothing when it cannot keep its promises", async () => {
    const db = await freshDb();
    // Sabotage: an entry that already exists makes the seed's insert collide.
    await db.run("insert into entries (metric_id, week_start, value, source) values ($1, '2026-12-07', 1, 'manual')", [await metricId(db, "revenue")]);
    await expect(seed(db, "2026-12-14")).rejects.toThrow();
    expect(await db.all("select 1 from entries")).toHaveLength(1);
    expect(await db.all("select 1 from notes")).toHaveLength(0);
  });
});
