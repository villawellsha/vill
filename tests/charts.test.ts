import { describe, expect, it } from "vitest";
import { alarmChart, costStack, funnel, opsStrip, revenueMonthly, revenueWeekly, scorecard, sparkline } from "@/lib/kpi/charts";
import { loadDataset, metricByKey } from "@/lib/kpi/series";
import { weeksEndingAt } from "@/lib/kpi/weeks";
import { seed } from "@/lib/seed";
import type { Db } from "@/lib/db-core";
import { freshDb, metricId, put } from "./helpers";

const TODAY = "2026-12-14";
const REF = "2026-12-07";
const WEEKS = weeksEndingAt(REF, 26);

const remove = async (db: Db, key: string, week: string) =>
  db.run("delete from entries where metric_id = $1 and week_start = $2", [await metricId(db, key), week]);

/** Every number anywhere inside a chart's props. */
function numbers(x: unknown): number[] {
  if (typeof x === "number") return [x];
  if (Array.isArray(x)) return x.flatMap(numbers);
  if (x && typeof x === "object") return Object.values(x).flatMap(numbers);
  return [];
}

describe("series handed to charts: missing stays missing", () => {
  it("a week with no value is null in every series, never zero", async () => {
    const db = await freshDb();
    await seed(db, TODAY);
    await remove(db, "revenue", WEEKS[20]);
    await remove(db, "direct_costs", WEEKS[22]);
    await remove(db, "opex_utilities", WEEKS[10]);
    await remove(db, "cancellations", WEEKS[24]);
    const ds = await loadDataset(db);

    // Sparklines (last 12 weeks = WEEKS[14..25]).
    const spark = sparkline(ds, metricByKey(ds, "revenue"), REF);
    expect(spark).toHaveLength(12);
    expect(spark[6]).toEqual({ week: WEEKS[20], value: null });
    expect(spark.filter((p) => p.value === null)).toHaveLength(1);
    expect(spark.some((p) => p.value === 0)).toBe(false);
    // The seeded gap: weekend slots were not recorded in WEEKS[14].
    expect(sparkline(ds, metricByKey(ds, "weekend_slots_pct"), REF)[0]).toEqual({ week: WEEKS[14], value: null });
    // Derived series inherit the gap from either input.
    const margin = sparkline(ds, metricByKey(ds, "gross_margin_pct"), REF);
    expect(margin.filter((p) => p.value === null).map((p) => p.week)).toEqual([WEEKS[20], WEEKS[22]]);
    expect(sparkline(ds, metricByKey(ds, "avg_booking_value"), REF)[6].value).toBeNull();

    // Revenue chart.
    const weekly = revenueWeekly(ds, REF);
    expect(weekly).toHaveLength(26);
    expect(weekly[20]).toMatchObject({ key: WEEKS[20], value: null, onTarget: null });
    expect(weekly[20].target).toBe(60000); // the target line carries on through the gap
    expect(weekly.filter((p) => p.value === null)).toHaveLength(1);
    expect(weekly.some((p) => p.value === 0)).toBe(false);

    // Cost stack: the missing cost is null, and so are the total and surplus that would need it.
    const stack = costStack(ds, REF);
    expect(stack.points).toHaveLength(26);
    expect(stack.points[22].costs.direct_costs).toBeNull();
    expect(stack.points[22].total).toBeNull();
    expect(stack.points[22].surplus).toBeNull();
    expect(stack.points[22].revenue).toBe(69400);
    expect(stack.points[10].costs.opex_utilities).toBeNull();
    expect(stack.points[20].revenue).toBeNull();
    expect(stack.points[20].surplus).toBeNull();
    expect(stack.points[20].total).not.toBeNull();
    expect(numbers(stack.points).includes(0)).toBe(false);

    // Alarm chart: the gap breaks the cancellations streak and shows as a gap.
    const chart = alarmChart(ds, metricByKey(ds, "cancellations"), REF);
    expect(chart.find((p) => p.week === WEEKS[24])).toMatchObject({ value: null, breach: null });
    expect(chart.find((p) => p.week === REF)).toMatchObject({ value: 2, breach: true });

    // Tiles.
    const tiles = [...scorecard(ds, REF), ...opsStrip(ds, REF)];
    expect(tiles.map((t) => t.key)).toEqual(["revenue", "gross_margin_pct", "cash_collected", "enquiries", "conversion_pct", "bookings_held", "weekend_slots_pct", "cancellations", "overdue_balances", "avg_booking_value"]);
    expect(tiles.find((t) => t.key === "cancellations")!.change).toBeNull(); // last week is missing
  });

  it("a month with no values is null in the monthly chart and the funnel", async () => {
    const db = await freshDb();
    await seed(db, TODAY);
    // Wipe October's revenue and December's reservations.
    await db.run("delete from entries where metric_id = $1 and week_start like '2026-10-%'", [await metricId(db, "revenue")]);
    await db.run("delete from entries where metric_id = $1 and week_start like '2026-12-%'", [await metricId(db, "reservations")]);
    const ds = await loadDataset(db);

    const months = revenueMonthly(ds, REF);
    expect(months.map((m) => m.key)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(months[4]).toMatchObject({ value: null, onTarget: null, partial: false });
    expect(months.some((m) => m.value === 0)).toBe(false);
    // December has one of its four weeks so far; June's first Mondays are before the 26-week window but still count if entered.
    expect(months[6]).toMatchObject({ partial: true, coverage: "1 of 4 weeks", value: 71300 });
    expect(months[5]).toMatchObject({ partial: false, coverage: "5 of 5 weeks" });

    const f = funnel(ds, REF);
    expect(f.month).toBe("2026-12");
    expect(f.stages.map((s) => s.value)).toEqual([49, null, 11]);
    expect(f.steps.map((s) => s.pct)).toEqual([null, null]);
    expect(f.overall).toBeCloseTo((11 / 49) * 100, 10);
  });

  it("the funnel uses monthly sums", async () => {
    const db = await freshDb();
    await seed(db, TODAY);
    const ds = await loadDataset(db);
    const f = funnel(ds, "2026-11-30"); // November: seed weeks 20 to 24
    expect(f.stages.map((s) => s.value)).toEqual([44 + 36 + 33 + 34 + 37, 17 + 13 + 12 + 13 + 14, 9 + 9 + 8 + 9 + 9]);
    expect(f.steps[0].pct).toBeCloseTo((69 / 184) * 100, 10);
    expect(f.steps[1].pct).toBeCloseTo((44 / 69) * 100, 10);
    expect(f.overall).toBeCloseTo((44 / 184) * 100, 10);
    expect(f.coverage).toBe("5 of 5 weeks");
  });

  it("an empty database gives all-missing series: no zeros, no flat lines", async () => {
    const ds = await loadDataset(await freshDb());
    for (const metric of ds.metrics) {
      expect(sparkline(ds, metric, REF).every((p) => p.value === null)).toBe(true);
      expect(alarmChart(ds, metric, REF).every((p) => p.value === null)).toBe(true);
    }
    expect(revenueWeekly(ds, REF).every((p) => p.value === null)).toBe(true);
    expect(revenueMonthly(ds, REF).every((p) => p.value === null)).toBe(true);
    const stack = costStack(ds, REF);
    expect(stack.points.every((p) => p.revenue === null && p.total === null && p.surplus === null && Object.values(p.costs).every((v) => v === null))).toBe(true);
    expect(funnel(ds, REF).stages.every((s) => s.value === null)).toBe(true);
    expect(funnel(ds, REF).overall).toBeNull();
    for (const tile of [...scorecard(ds, REF), ...opsStrip(ds, REF)]) {
      expect(tile).toMatchObject({ value: null, valueText: "—", missing: true, change: null, bar: null, inAlarm: false });
    }
  });

  it("an entered zero is a real zero, not a gap", async () => {
    const db = await freshDb();
    await put(db, "overdue_balances", REF, 0);
    await put(db, "revenue", REF, 0);
    const ds = await loadDataset(db);
    expect(sparkline(ds, metricByKey(ds, "overdue_balances"), REF)[11]).toEqual({ week: REF, value: 0 });
    expect(revenueWeekly(ds, REF)[25].value).toBe(0);
    expect(opsStrip(ds, REF).find((t) => t.key === "overdue_balances")).toMatchObject({ value: 0, valueText: "0", missing: false });
  });

  it("the revenue target line follows per-week overrides, and notes ride on their weeks", async () => {
    const db = await freshDb();
    await seed(db, TODAY);
    const ds = await loadDataset(db);
    const weekly = revenueWeekly(ds, REF);
    expect(weekly[6].target).toBe(75000);
    expect(weekly[19].target).toBe(80000);
    expect(weekly[24]).toMatchObject({ target: 80000, value: 77600, onTarget: false, note: "Launched FB ads" });
    expect(weekly[25]).toMatchObject({ target: 60000, value: 71300, onTarget: true, note: null, isRef: true });
    expect(weekly[11].note).toBe("Typhoon, 2 events moved");
    expect(weekly.filter((p) => p.note).length).toBe(3);
  });

  it("tiles carry compact and full figures", async () => {
    const db = await freshDb();
    await seed(db, TODAY);
    const ds = await loadDataset(db);
    const [revenue, margin] = scorecard(ds, REF);
    expect(revenue).toMatchObject({ valueText: "₱71.3k", valueFull: "₱71,300", inAlarm: false, missing: false });
    expect(revenue.bar).toMatchObject({ onTarget: true, label: "₱71.3k of ₱60k" });
    expect(revenue.change).toMatchObject({ arrow: "down", tone: "bad", label: "−8.1%" });
    expect(margin).toMatchObject({ valueText: "61.6%", inAlarm: true, streak: 3 });
    expect(margin.bar!.onTarget).toBe(false);
  });
});
