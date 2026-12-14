import { describe, expect, it } from "vitest";
import { activeAlarms } from "@/lib/kpi/alarms";
import { scorecard } from "@/lib/kpi/charts";
import { loadDataset, metricByKey, targetAt } from "@/lib/kpi/series";
import { createMetric, deleteMetric, removeOverride, saveOverride, updateMetric, type MetricInput } from "@/lib/metrics";
import { seed } from "@/lib/seed";
import { freshDb, metricId, put } from "./helpers";

const base: MetricInput = { name: "Pool parties", help: "Parties held at the pool", unit: "count", direction: "up", category: "ops", aggregation: "sum", placement: "ops", target: 2, alarm_weeks: 3, sort: 500, active: true };
const W = "2026-12-07";

const row = async (db: Awaited<ReturnType<typeof freshDb>>, key: string) => db.get<Record<string, unknown>>("select * from metrics where key = $1", [key]);

describe("creating metrics", () => {
  it("adds an entered metric that shows up where it is placed", async () => {
    const db = await freshDb();
    await createMetric(db, { ...base, key: "pool_parties" });
    expect(await row(db, "pool_parties")).toMatchObject({ name: "Pool parties", kind: "entered", system: false, active: true, target: 2, alarm_weeks: 3, placement: "ops" });
    await put(db, "pool_parties", W, 3);
    const ds = await loadDataset(db);
    expect(metricByKey(ds, "pool_parties").unit).toBe("count");
  });

  it("requires a key of lowercase letters, digits and underscores, and a unique one", async () => {
    const db = await freshDb();
    for (const key of ["", "Pool", "pool parties", "pool-parties", "ñ", "x".repeat(41)]) {
      await expect(createMetric(db, { ...base, key })).rejects.toThrow(/key/i);
    }
    await expect(createMetric(db, { ...base, key: "revenue" })).rejects.toThrow(/already/);
    await expect(createMetric(db, { ...base, key: "pool_parties", name: "  " })).rejects.toThrow(/name/i);
    await expect(createMetric(db, { ...base, key: "pool_parties", target: -1 })).rejects.toThrow();
    await expect(createMetric(db, { ...base, key: "pool_parties", alarm_weeks: 0 })).rejects.toThrow();
  });
});

describe("editing metrics", () => {
  it("changes everything except the key", async () => {
    const db = await freshDb();
    const id = await metricId(db, "opex_marketing");
    await updateMetric(db, id, { ...base, name: "Ads", unit: "peso", direction: "down", category: "cost", placement: "none", target: 3500, alarm_weeks: null, sort: 7, key: "renamed" } as MetricInput);
    expect(await row(db, "opex_marketing")).toMatchObject({ id, name: "Ads", target: 3500, alarm_weeks: null, sort: 7, key: "opex_marketing" });
    expect(await row(db, "renamed")).toBeUndefined();
  });

  it("derived metrics take a new name, target, alarm and placement only", async () => {
    const db = await freshDb();
    const id = await metricId(db, "gross_margin_pct");
    await updateMetric(db, id, { ...base, name: "Margin", unit: "peso", direction: "down", category: "ops", aggregation: "sum", placement: "ops", target: 60, alarm_weeks: 2, sort: 999, active: false });
    expect(await row(db, "gross_margin_pct")).toMatchObject({
      name: "Margin", target: 60, alarm_weeks: 2, placement: "ops",
      unit: "percent", direction: "up", category: "revenue", aggregation: "average", kind: "derived", active: true, sort: 20,
    });
  });

  it("a derived metric is saved from the four fields its form sends", async () => {
    const db = await freshDb();
    const id = await metricId(db, "conversion_pct");
    await updateMetric(db, id, { name: "Conversion", target: "25", alarm_weeks: "", placement: "scorecard" } as unknown as MetricInput);
    expect(await row(db, "conversion_pct")).toMatchObject({ target: 25, alarm_weeks: null, unit: "percent" });
    await expect(updateMetric(db, id, { name: "", target: "25", alarm_weeks: "", placement: "scorecard" } as unknown as MetricInput)).rejects.toThrow(/Name/);
  });

  it("metrics that feed a derived one cannot be archived", async () => {
    const db = await freshDb();
    for (const key of ["revenue", "direct_costs", "enquiries", "confirmed", "bookings_held"]) {
      const current = (await row(db, key))!;
      await expect(updateMetric(db, current.id as number, { ...base, name: current.name as string, active: false })).rejects.toThrow(/cannot be archived/);
      expect((await row(db, key))!.active).toBe(true);
    }
  });

  it("archiving keeps the data but takes the metric off the dashboard and out of the alarms", async () => {
    const db = await freshDb();
    await seed(db, "2026-12-14");
    const id = await metricId(db, "cancellations");
    await updateMetric(db, id, { ...base, name: "Cancellations", direction: "down", target: 1, active: false });
    const ds = await loadDataset(db);
    expect(activeAlarms(ds, W).map((a) => a.metric.key)).toEqual(["gross_margin_pct"]);
    expect((await db.get<{ n: number }>("select count(*)::int as n from entries where metric_id = $1", [id]))!.n).toBe(26);
  });

  it("a new target changes the verdict at once", async () => {
    const db = await freshDb();
    await seed(db, "2026-12-14");
    const revenue = (await row(db, "revenue"))!;
    await updateMetric(db, revenue.id as number, { ...base, name: "Booking revenue", unit: "peso", category: "revenue", placement: "scorecard", target: 90000, alarm_weeks: 3, sort: 10 });
    const ds = await loadDataset(db);
    expect(scorecard(ds, W)[0].bar).toMatchObject({ onTarget: false, label: "₱71.3k of ₱90k" });
    expect(activeAlarms(ds, W).map((a) => a.metric.key)).toContain("revenue");
  });
});

describe("deleting metrics", () => {
  it("removes a metric that has no data", async () => {
    const db = await freshDb();
    const { id } = await createMetric(db, { ...base, key: "pool_parties" });
    await saveOverride(db, id, W, 5);
    await deleteMetric(db, id);
    expect(await row(db, "pool_parties")).toBeUndefined();
    expect(await db.all("select 1 from targets_override")).toHaveLength(0);
  });

  it("refuses when the metric has data (archive it instead), is a system metric or is derived", async () => {
    const db = await freshDb();
    const { id } = await createMetric(db, { ...base, key: "pool_parties" });
    await put(db, "pool_parties", W, 3);
    await expect(deleteMetric(db, id)).rejects.toThrow(/archive/i);
    await expect(deleteMetric(db, await metricId(db, "revenue"))).rejects.toThrow(/cannot be deleted/);
    await expect(deleteMetric(db, await metricId(db, "conversion_pct"))).rejects.toThrow(/cannot be deleted/);
    await expect(deleteMetric(db, 9999)).rejects.toThrow(/not found/i);
    expect(await db.all("select 1 from metrics")).toHaveLength(18);
  });
});

describe("per-week target overrides", () => {
  it("can be added, edited and removed", async () => {
    const db = await freshDb();
    const id = await metricId(db, "revenue");
    const target = async () => {
      const ds = await loadDataset(db);
      return targetAt(ds, metricByKey(ds, "revenue"), "2026-12-21");
    };
    await saveOverride(db, id, "2026-12-21", 85000); // a future peak week may be set ahead of time
    expect(await target()).toBe(85000);
    await saveOverride(db, id, "2026-12-21", 90000);
    expect(await target()).toBe(90000);
    expect(await db.all("select 1 from targets_override")).toHaveLength(1);
    await removeOverride(db, id, "2026-12-21");
    expect(await target()).toBe(60000);
  });

  it("must be for a Monday and not negative, on a metric that exists", async () => {
    const db = await freshDb();
    const id = await metricId(db, "revenue");
    await expect(saveOverride(db, id, "2026-12-23", 85000)).rejects.toThrow(/not a Monday.*2026-12-21/);
    await expect(saveOverride(db, id, "nonsense", 85000)).rejects.toThrow();
    await expect(saveOverride(db, id, "2026-12-21", -5)).rejects.toThrow(/negative/);
    await expect(saveOverride(db, 9999, "2026-12-21", 5)).rejects.toThrow(/not found/i);
    expect(await db.all("select 1 from targets_override")).toHaveLength(0);
  });
});
