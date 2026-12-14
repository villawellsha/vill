import { describe, expect, it } from "vitest";
import { defaultEntryWeek, saveWeek } from "@/lib/entries";
import { parseEntry } from "@/lib/kpi/format";
import { loadDataset, metricByKey, valueAt } from "@/lib/kpi/series";
import { seed } from "@/lib/seed";
import { freshDb, put } from "./helpers";

const NOW = "2026-12-14"; // the current calendar week
const W = "2026-12-07";

const entries = async (db: Awaited<ReturnType<typeof freshDb>>) =>
  db.all<{ key: string; week_start: string; value: number; source: string }>(
    "select m.key, e.week_start, e.value, e.source from entries e join metrics m on m.id = e.metric_id order by m.key, e.week_start",
  );

describe("typed values", () => {
  it("accepts plain numbers, pesos, commas and percent signs", () => {
    expect(parseEntry("64,300")).toBe(64300);
    expect(parseEntry("₱64,300")).toBe(64300);
    expect(parseEntry("₱ 64,300.50")).toBe(64300.5);
    expect(parseEntry("92.5%")).toBe(92.5);
    expect(parseEntry(" 12 ")).toBe(12);
    expect(parseEntry("0")).toBe(0);
  });

  it("an empty field is missing, not zero; anything else is invalid", () => {
    expect(parseEntry("")).toBeNull();
    expect(parseEntry("   ")).toBeNull();
    for (const bad of ["abc", "-5", "1e3", "12 13x", "₱", "%", "1.2.3", "--", "NaN", "Infinity"]) expect(parseEntry(bad)).toBe("invalid");
  });
});

describe("saving a week", () => {
  it("writes the whole week and the note in one go", async () => {
    const db = await freshDb();
    const result = await saveWeek(db, { week: W, values: { revenue: "₱64,300", weekend_slots_pct: "92.5%", enquiries: "40", cancellations: "" }, note: "  Busy week  " }, NOW);
    expect(result).toMatchObject({ saved: 3, removed: 0 });
    expect(await entries(db)).toEqual([
      { key: "enquiries", week_start: W, value: 40, source: "manual" },
      { key: "revenue", week_start: W, value: 64300, source: "manual" },
      { key: "weekend_slots_pct", week_start: W, value: 92.5, source: "manual" },
    ]);
    expect(await db.get("select text from notes where week_start = $1", [W])).toEqual({ text: "Busy week" });
  });

  it("replaces a value rather than adding to it", async () => {
    const db = await freshDb();
    await saveWeek(db, { week: W, values: { revenue: "60000" }, note: "" }, NOW);
    await saveWeek(db, { week: W, values: { revenue: "61000" }, note: "" }, NOW);
    expect(await entries(db)).toEqual([{ key: "revenue", week_start: W, value: 61000, source: "manual" }]);
  });

  it("clearing a field removes the entry, making the week missing for that metric", async () => {
    const db = await freshDb();
    await saveWeek(db, { week: W, values: { revenue: "60000", enquiries: "40" }, note: "Note" }, NOW);
    const result = await saveWeek(db, { week: W, values: { revenue: "", enquiries: "40" }, note: "" }, NOW);
    expect(result).toMatchObject({ saved: 0, removed: 1 });
    const ds = await loadDataset(db);
    expect(valueAt(ds, metricByKey(ds, "revenue"), W)).toBeNull();
    expect(valueAt(ds, metricByKey(ds, "enquiries"), W)).toBe(40);
    expect(await db.all("select 1 from notes")).toHaveLength(0); // an emptied note is removed too
  });

  it("leaves metrics that were not on the form alone", async () => {
    const db = await freshDb();
    await put(db, "confirmed", W, 9);
    await saveWeek(db, { week: W, values: { revenue: "60000" }, note: "" }, NOW);
    expect((await entries(db)).map((e) => e.key)).toEqual(["confirmed", "revenue"]);
  });

  it("refuses derived metrics, and saves nothing else from that form", async () => {
    const db = await freshDb();
    for (const key of ["gross_margin_pct", "conversion_pct", "avg_booking_value"]) {
      await expect(saveWeek(db, { week: W, values: { revenue: "60000", [key]: "70" }, note: "x" }, NOW)).rejects.toThrow(/calculated/);
    }
    // Even an empty value for a derived metric is refused: it is not on the form at all.
    await expect(saveWeek(db, { week: W, values: { gross_margin_pct: "" }, note: "" }, NOW)).rejects.toThrow(/calculated/);
    expect(await entries(db)).toEqual([]);
    expect(await db.all("select 1 from notes")).toHaveLength(0);
  });

  it("refuses a non-Monday, a future week, an unknown metric, text and negative numbers", async () => {
    const db = await freshDb();
    await expect(saveWeek(db, { week: "2026-12-08", values: { revenue: "1" }, note: "" }, NOW)).rejects.toThrow(/not a Monday.*2026-12-07/);
    await expect(saveWeek(db, { week: "2026-12-21", values: { revenue: "1" }, note: "" }, NOW)).rejects.toThrow(/future/);
    await expect(saveWeek(db, { week: W, values: { nope: "1" }, note: "" }, NOW)).rejects.toThrow(/Unknown metric/);
    await expect(saveWeek(db, { week: W, values: { revenue: "lots" }, note: "" }, NOW)).rejects.toThrow(/Booking revenue/);
    await expect(saveWeek(db, { week: W, values: { enquiries: "40", revenue: "-5" }, note: "" }, NOW)).rejects.toThrow(/negative/);
    expect(await entries(db)).toEqual([]); // the good value in the same form was not saved either
    // The week in progress may be entered.
    await expect(saveWeek(db, { week: NOW, values: { revenue: "1" }, note: "" }, NOW)).resolves.toMatchObject({ saved: 1 });
  });

  it("the database itself refuses an entry for a derived metric", async () => {
    const db = await freshDb();
    const id = (await db.get<{ id: number }>("select id from metrics where key = 'gross_margin_pct'"))!.id;
    await expect(db.run("insert into entries (metric_id, week_start, value, source) values ($1, $2, 70, 'manual')", [id, W])).rejects.toThrow(/derived/);
  });

  it("a saved week shows up in the dataset at once", async () => {
    const db = await freshDb();
    await seed(db, NOW);
    await saveWeek(db, { week: W, values: { revenue: "90000", direct_costs: "27000" }, note: "" }, NOW);
    const ds = await loadDataset(db);
    expect(valueAt(ds, metricByKey(ds, "gross_margin_pct"), W)).toBeCloseTo(70, 10);
  });
});

describe("default week on the entry page", () => {
  it("is the last completed week while that is not fully entered, then the week in progress", async () => {
    const db = await freshDb();
    expect(defaultEntryWeek(await loadDataset(db), NOW)).toBe(W);
    await seed(db, NOW); // the seed fills every metric for the week of 7 December
    expect(defaultEntryWeek(await loadDataset(db), NOW)).toBe(NOW);
    await db.run("delete from entries where week_start = $1 and metric_id = (select id from metrics where key = 'opex_other')", [W]);
    expect(defaultEntryWeek(await loadDataset(db), NOW)).toBe(W);
  });
});
