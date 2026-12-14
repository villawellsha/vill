import { describe, expect, it } from "vitest";
import { avgBookingValue, conversionPct, DERIVED, grossMarginPct } from "@/lib/kpi/derived";
import { loadDataset, metricByKey, valueAt } from "@/lib/kpi/series";
import { freshDb, put } from "./helpers";

const W = "2026-12-07";

describe("derived metrics", () => {
  it("match the three worked examples", () => {
    expect(grossMarginPct(64000, 19200)).toBeCloseTo(70.0, 10);
    expect(conversionPct(9, 40)).toBeCloseTo(22.5, 10);
    expect(avgBookingValue(64000, 8)).toBe(8000);
  });

  it("are calculated on read from the entered values", async () => {
    const db = await freshDb();
    await put(db, "revenue", W, 64000);
    await put(db, "direct_costs", W, 19200);
    await put(db, "enquiries", W, 40);
    await put(db, "confirmed", W, 9);
    await put(db, "bookings_held", W, 8);
    const ds = await loadDataset(db);
    expect(valueAt(ds, metricByKey(ds, "gross_margin_pct"), W)).toBeCloseTo(70.0, 10);
    expect(valueAt(ds, metricByKey(ds, "conversion_pct"), W)).toBeCloseTo(22.5, 10);
    expect(valueAt(ds, metricByKey(ds, "avg_booking_value"), W)).toBe(8000);
    // Nothing was stored for them.
    expect(await db.all("select 1 from entries e join metrics m on m.id = e.metric_id where m.kind = 'derived'")).toHaveLength(0);
  });

  it("a missing input gives missing", async () => {
    expect(grossMarginPct(64000, null)).toBeNull();
    expect(grossMarginPct(null, 19200)).toBeNull();
    expect(conversionPct(null, 40)).toBeNull();
    expect(conversionPct(9, null)).toBeNull();
    expect(avgBookingValue(null, 8)).toBeNull();
    expect(avgBookingValue(64000, null)).toBeNull();
    const db = await freshDb();
    await put(db, "revenue", W, 64000); // direct costs, enquiries, bookings not entered
    const ds = await loadDataset(db);
    for (const key of Object.keys(DERIVED)) expect(valueAt(ds, metricByKey(ds, key), W)).toBeNull();
  });

  it("a zero divisor gives missing, not zero and not an error", async () => {
    expect(grossMarginPct(0, 0)).toBeNull();
    expect(grossMarginPct(0, 500)).toBeNull();
    expect(conversionPct(0, 0)).toBeNull();
    expect(conversionPct(3, 0)).toBeNull();
    expect(avgBookingValue(0, 0)).toBeNull();
    expect(avgBookingValue(5000, 0)).toBeNull();
    const db = await freshDb();
    for (const key of ["revenue", "direct_costs", "enquiries", "confirmed", "bookings_held"]) await put(db, key, W, 0);
    const ds = await loadDataset(db);
    for (const key of Object.keys(DERIVED)) expect(valueAt(ds, metricByKey(ds, key), W)).toBeNull();
  });

  it("a zero numerator is a real zero", () => {
    expect(conversionPct(0, 40)).toBe(0);
    expect(grossMarginPct(1000, 1000)).toBe(0);
  });
});
