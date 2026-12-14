import { describe, expect, it } from "vitest";
import { loadDataset, metricByKey, monthly } from "@/lib/kpi/series";
import { weeksOfMonth } from "@/lib/kpi/weeks";
import { freshDb, override, putMany } from "./helpers";

// October 2026 has four Mondays, November has five.
const OCT = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"];
const NOV = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"];
const AS_OF = "2026-12-07";

const by = (weeks: string[], values: number[]) => Object.fromEntries(values.map((v, i) => [weeks[i], v]));

async function october() {
  const db = await freshDb();
  await putMany(db, "revenue", by(OCT, [60000, 62000, 58000, 70000])); // 250,000
  await putMany(db, "direct_costs", by(OCT, [18000, 20000, 20000, 22000])); // 80,000
  await putMany(db, "enquiries", by(OCT, [40, 50, 30, 80])); // 200
  await putMany(db, "confirmed", by(OCT, [10, 10, 9, 11])); // 40
  await putMany(db, "bookings_held", by(OCT, [8, 8, 7, 9])); // 32
  await putMany(db, "weekend_slots_pct", by(OCT, [70, 80, 90, 60])); // mean 75
  return db;
}

describe("monthly view", () => {
  it("groups weeks by the month of their Monday", () => {
    expect(weeksOfMonth("2026-10")).toEqual(OCT);
    expect(weeksOfMonth("2026-11")).toEqual(NOV);
    expect(weeksOfMonth("2027-01")).toEqual(["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"]);
  });

  it("sums peso and count metrics, and sums their weekly targets", async () => {
    const db = await october();
    await override(db, "revenue", "2026-10-19", 75000);
    const ds = await loadDataset(db);
    expect(monthly(ds, metricByKey(ds, "revenue"), "2026-10", AS_OF)).toMatchObject({
      value: 250000,
      target: 60000 + 60000 + 75000 + 60000,
      onTarget: false,
      weeksWithData: 4,
      weeksInMonth: 4,
      partial: false,
    });
    expect(monthly(ds, metricByKey(ds, "enquiries"), "2026-10", AS_OF)).toMatchObject({ value: 200, target: 160, onTarget: true });
  });

  it("averages percentages that are entered directly", async () => {
    const ds = await loadDataset(await october());
    expect(monthly(ds, metricByKey(ds, "weekend_slots_pct"), "2026-10", AS_OF)).toMatchObject({ value: 75, target: 70, onTarget: true, partial: false });
  });

  it("recalculates derived metrics from the monthly sums, not from weekly averages", async () => {
    const ds = await loadDataset(await october());
    // (250,000 − 80,000) ÷ 250,000 = 68%. The mean of the four weekly margins would be 67.96%.
    expect(monthly(ds, metricByKey(ds, "gross_margin_pct"), "2026-10", AS_OF).value).toBeCloseTo(68, 10);
    expect(monthly(ds, metricByKey(ds, "conversion_pct"), "2026-10", AS_OF).value).toBeCloseTo(20, 10); // 40 ÷ 200
    expect(monthly(ds, metricByKey(ds, "avg_booking_value"), "2026-10", AS_OF).value).toBe(7812.5); // 250,000 ÷ 32
    expect(monthly(ds, metricByKey(ds, "gross_margin_pct"), "2026-10", AS_OF)).toMatchObject({ target: 65, onTarget: true, partial: false });
  });

  it("flags a partial month and says how many weeks it covers", async () => {
    const db = await october();
    await putMany(db, "revenue", by(NOV, [61000, 59000, 64000])); // three of five weeks
    await putMany(db, "weekend_slots_pct", by(NOV, [80, 60]));
    const ds = await loadDataset(db);
    expect(monthly(ds, metricByKey(ds, "revenue"), "2026-11", AS_OF)).toMatchObject({
      value: 184000,
      target: 180000, // only the weeks that have values
      weeksWithData: 3,
      weeksInMonth: 5,
      partial: true,
      coverage: "3 of 5 weeks",
    });
    expect(monthly(ds, metricByKey(ds, "weekend_slots_pct"), "2026-11", AS_OF)).toMatchObject({ value: 70, weeksWithData: 2, partial: true, coverage: "2 of 5 weeks" });
  });

  it("a month still in progress is partial", async () => {
    const ds = await loadDataset(await october());
    // Looking at the dashboard as of 12 October: only two weeks count.
    expect(monthly(ds, metricByKey(ds, "revenue"), "2026-10", "2026-10-12")).toMatchObject({ value: 122000, weeksWithData: 2, weeksInMonth: 4, partial: true, coverage: "2 of 4 weeks" });
  });

  it("an empty month is missing, not zero", async () => {
    const ds = await loadDataset(await october());
    for (const key of ["revenue", "weekend_slots_pct", "gross_margin_pct", "conversion_pct", "avg_booking_value"]) {
      expect(monthly(ds, metricByKey(ds, key), "2026-09", AS_OF)).toMatchObject({ value: null, weeksWithData: 0, partial: false, onTarget: null });
    }
  });

  it("a derived monthly figure is missing when an input has no values or the divisor sums to zero", async () => {
    const db = await freshDb();
    await putMany(db, "revenue", by(OCT, [60000, 62000]));
    await putMany(db, "enquiries", by(OCT, [0, 0]));
    await putMany(db, "confirmed", by(OCT, [0, 0]));
    const ds = await loadDataset(db);
    expect(monthly(ds, metricByKey(ds, "gross_margin_pct"), "2026-10", AS_OF).value).toBeNull(); // no direct costs
    expect(monthly(ds, metricByKey(ds, "conversion_pct"), "2026-10", AS_OF).value).toBeNull(); // 0 ÷ 0
  });
});
