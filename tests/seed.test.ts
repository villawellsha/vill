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

import { activeAlarms, alarmAt, clearedAlarms } from "@/lib/kpi/alarms";
import { loadDataset, metricByKey, referenceWeek } from "@/lib/kpi/series";
import { addWeeks, mondayOf } from "@/lib/kpi/weeks";

describe("seed promises", () => {
  // Whatever day the seed runs, the story is the same.
  for (const today of ["2026-12-14", "2026-12-16", "2027-01-03", "2027-01-04", "2028-03-01"]) {
    it(`exactly two metrics are in alarm at the reference week (seeded on ${today})`, async () => {
      const db = await freshDb();
      const { weeks } = await seed(db, today);
      const ds = await loadDataset(db);
      const ref = referenceWeek(ds, mondayOf(today))!;
      expect(ref).toBe(weeks[25]);
      expect(ref).toBe(addWeeks(mondayOf(today), -1));
      const alarms = activeAlarms(ds, ref);
      expect(alarms.map((a) => a.metric.key).sort()).toEqual(["cancellations", "gross_margin_pct"]);
      expect(alarms.find((a) => a.metric.key === "gross_margin_pct")).toMatchObject({ streak: 3, text: "Gross margin 3 weeks below 65%" });
      expect(alarms.find((a) => a.metric.key === "cancellations")).toMatchObject({ streak: 4, text: "Cancellations 4 weeks above 1" });
    });
  }

  it("one metric was in alarm two weeks ago and has recovered", async () => {
    const db = await freshDb();
    const { weeks } = await seed(db, "2026-12-14");
    const ds = await loadDataset(db);
    const enquiries = metricByKey(ds, "enquiries");
    expect(alarmAt(ds, enquiries, weeks[23])).toEqual({ inAlarm: true, streak: 3 });
    expect(alarmAt(ds, enquiries, weeks[25])).toEqual({ inAlarm: false, streak: 0 });
    expect(clearedAlarms(ds, weeks[25]).map((c) => c.metric.key)).toEqual(["enquiries"]);
  });

  it("refuses to load data that does not produce exactly those two alarms", async () => {
    const db = await freshDb();
    // With a cancellations limit of 5 there would be only one alarm.
    await db.run("update metrics set target = 5 where key = 'cancellations'");
    await expect(seed(db, "2026-12-14")).rejects.toThrow(/Seed self-check failed: expected exactly these alarms/);
    expect(await db.all("select 1 from entries")).toHaveLength(0);
  });
});
