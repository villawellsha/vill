import { describe, expect, it } from "vitest";
import { activeAlarms, alarmAt, alarmText, clearedAlarms, missingNotices } from "@/lib/kpi/alarms";
import { loadDataset, metricByKey } from "@/lib/kpi/series";
import { weeksEndingAt } from "@/lib/kpi/weeks";
import type { Db } from "@/lib/db-core";
import { freshDb, override, put, putMany, setRule } from "./helpers";

// W[7] is the reference week.
const W = weeksEndingAt("2026-12-07", 8);
const REF = W[7];

/** Revenue: target 60,000, alarm after 3 weeks. `values` are for the last weeks, ending at REF; null = not entered. */
async function revenue(db: Db, values: (number | null)[]) {
  const weeks = W.slice(W.length - values.length);
  for (let i = 0; i < values.length; i++) if (values[i] !== null) await put(db, "revenue", weeks[i], values[i]!);
}

const state = async (db: Db, key = "revenue", week = REF) => {
  const ds = await loadDataset(db);
  return alarmAt(ds, metricByKey(ds, key), week);
};

describe("alarms", () => {
  it("does not alarm at N−1 breach weeks", async () => {
    const db = await freshDb();
    await revenue(db, [70000, 50000, 50000]);
    expect(await state(db)).toEqual({ inAlarm: false, streak: 2 });
  });

  it("alarms at N breach weeks", async () => {
    const db = await freshDb();
    await revenue(db, [70000, 50000, 50000, 50000]);
    expect(await state(db)).toEqual({ inAlarm: true, streak: 3 });
  });

  it("keeps counting the streak past N", async () => {
    const db = await freshDb();
    await revenue(db, [70000, 50000, 50000, 50000, 50000, 59999]);
    expect(await state(db)).toEqual({ inAlarm: true, streak: 5 });
  });

  it("clears the week the metric is back on target", async () => {
    const db = await freshDb();
    await revenue(db, [50000, 50000, 50000, 50000, 60000]); // exactly on target is not a breach
    expect(await state(db)).toEqual({ inAlarm: false, streak: 0 });
    expect(await state(db, "revenue", W[6])).toEqual({ inAlarm: true, streak: 4 });
    const ds = await loadDataset(db);
    expect(clearedAlarms(ds, REF).map((c) => c.metric.key)).toEqual(["revenue"]);
    expect(activeAlarms(ds, REF)).toHaveLength(0);
    expect(activeAlarms(ds, W[6]).map((a) => a.metric.key)).toEqual(["revenue"]);
  });

  it("a missing week inside the window prevents the alarm and breaks the streak", async () => {
    const db = await freshDb();
    await revenue(db, [50000, 50000, null, 50000]);
    expect(await state(db)).toEqual({ inAlarm: false, streak: 1 });
    // The reference week itself missing.
    const db2 = await freshDb();
    await revenue(db2, [50000, 50000, 50000, null]);
    expect(await state(db2)).toEqual({ inAlarm: false, streak: 0 });
  });

  it("a missing week is not a pass either: nothing is reported as cleared", async () => {
    const db = await freshDb();
    await revenue(db, [50000, 50000, 50000, null]);
    const ds = await loadDataset(db);
    expect(activeAlarms(ds, W[6])).toHaveLength(1);
    expect(clearedAlarms(ds, REF)).toHaveLength(0);
  });

  it("uses per-week overrides for their weeks", async () => {
    // 70,000 beats the constant 60,000, but each of the last three weeks had a bar of 80,000.
    const db = await freshDb();
    await revenue(db, [70000, 70000, 70000]);
    expect(await state(db)).toEqual({ inAlarm: false, streak: 0 });
    for (const week of W.slice(5)) await override(db, "revenue", week, 80000);
    expect(await state(db)).toEqual({ inAlarm: true, streak: 3 });

    // And the other way: 55,000 misses 60,000, but the middle week's bar was lowered to 50,000.
    const db2 = await freshDb();
    await revenue(db2, [55000, 55000, 55000]);
    expect(await state(db2)).toEqual({ inAlarm: true, streak: 3 });
    await override(db2, "revenue", W[6], 50000);
    expect(await state(db2)).toEqual({ inAlarm: false, streak: 1 });
  });

  it("never alarms without a target or without alarm_weeks", async () => {
    const db = await freshDb();
    await revenue(db, [1, 1, 1, 1, 1, 1]);
    await setRule(db, "revenue", null, 3);
    expect(await state(db)).toEqual({ inAlarm: false, streak: 0 });
    await setRule(db, "revenue", 60000, null);
    expect(await state(db)).toEqual({ inAlarm: false, streak: 6 });
  });

  it("works for down-is-better and derived metrics", async () => {
    const db = await freshDb();
    await putMany(db, "cancellations", { [W[4]]: 1, [W[5]]: 2, [W[6]]: 3, [W[7]]: 2 }); // max 1, alarm after 3
    expect(await state(db, "cancellations")).toEqual({ inAlarm: true, streak: 3 });
    for (const week of W.slice(5)) {
      await put(db, "revenue", week, 70000);
      await put(db, "direct_costs", week, 28000); // 60% margin, target 65, alarm after 3
    }
    expect(await state(db, "gross_margin_pct")).toEqual({ inAlarm: true, streak: 3 });
    const ds = await loadDataset(db);
    expect(activeAlarms(ds, REF).map((a) => a.metric.key).sort()).toEqual(["cancellations", "gross_margin_pct"]);
  });

  it("marks an alarm as new in the week it first fires", async () => {
    const db = await freshDb();
    await revenue(db, [70000, 50000, 50000, 50000, 50000]);
    const ds = await loadDataset(db);
    expect(activeAlarms(ds, W[6])[0]).toMatchObject({ isNew: true, streak: 3 });
    expect(activeAlarms(ds, REF)[0]).toMatchObject({ isNew: false, streak: 4 });
  });

  it("ignores archived metrics", async () => {
    const db = await freshDb();
    await putMany(db, "cancellations", { [W[5]]: 2, [W[6]]: 3, [W[7]]: 2 });
    await db.run("update metrics set active = false where key = 'cancellations'");
    const ds = await loadDataset(db);
    expect(activeAlarms(ds, REF)).toHaveLength(0);
    expect(missingNotices(ds, REF).some((n) => n.metric.key === "cancellations")).toBe(false);
  });
});

describe("alarm text", () => {
  it("reads correctly for an up-is-better metric", () => {
    expect(alarmText({ name: "Gross margin", unit: "percent", direction: "up" }, 3, 65)).toBe("Gross margin 3 weeks below 65%");
    expect(alarmText({ name: "Booking revenue", unit: "peso", direction: "up" }, 5, 60000)).toBe("Booking revenue 5 weeks below ₱60,000");
  });

  it("reads correctly for a down-is-better metric", () => {
    expect(alarmText({ name: "Cancellations", unit: "count", direction: "down" }, 4, 1)).toBe("Cancellations 4 weeks above 1");
    expect(alarmText({ name: "Staff pay", unit: "peso", direction: "down" }, 1, 12000)).toBe("Staff pay 1 week above ₱12,000");
  });

  it("is built from the streak and the current target", async () => {
    const db = await freshDb();
    await putMany(db, "cancellations", { [W[4]]: 2, [W[5]]: 2, [W[6]]: 3, [W[7]]: 2 });
    for (const week of W.slice(5)) {
      await put(db, "revenue", week, 70000);
      await put(db, "direct_costs", week, 28000);
    }
    const ds = await loadDataset(db);
    expect(activeAlarms(ds, REF).map((a) => a.text).sort()).toEqual(["Cancellations 4 weeks above 1", "Gross margin 3 weeks below 65%"]);
  });
});

describe("no-data notices", () => {
  it("lists every active entered metric with no value in the reference week", async () => {
    const db = await freshDb();
    const entered = (await db.all<{ key: string }>("select key from metrics where kind = 'entered'")).map((m) => m.key);
    for (const key of entered) if (key !== "weekend_slots_pct") await put(db, key, REF, 5);
    const ds = await loadDataset(db);
    const notices = missingNotices(ds, REF);
    expect(notices.map((n) => n.text)).toEqual(["No data for Weekend slots booked this week"]);
  });

  it("explains a derived metric once: through its missing input, or as not calculable", async () => {
    const db = await freshDb();
    const entered = (await db.all<{ key: string }>("select key from metrics where kind = 'entered'")).map((m) => m.key);
    for (const key of entered) await put(db, key, REF, key === "enquiries" ? 0 : 5);
    const ds = await loadDataset(db);
    // Everything was entered, but conversion divides by zero enquiries.
    expect(missingNotices(ds, REF).map((n) => n.text)).toEqual(["Conversion cannot be calculated this week (New enquiries is zero)"]);
  });
});
