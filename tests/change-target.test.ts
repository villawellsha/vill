import { describe, expect, it } from "vitest";
import { changeAt, compare, loadDataset, metricByKey, referenceWeek, targetAt, versusTarget } from "@/lib/kpi/series";
import { freshDb, override, put, setRule } from "./helpers";

const PREV = "2026-11-30";
const W = "2026-12-07";

async function dataset(fill: (db: Awaited<ReturnType<typeof freshDb>>) => Promise<void>) {
  const db = await freshDb();
  await fill(db);
  return loadDataset(db);
}

describe("week-on-week change", () => {
  it("an improving down-is-better metric is green with a down arrow", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "cancellations", PREV, 3);
      await put(db, "cancellations", W, 1);
    });
    const change = changeAt(ds, metricByKey(ds, "cancellations"), W)!;
    expect(change.arrow).toBe("down");
    expect(change.tone).toBe("good");
    expect(change.label).toBe("−66.7%");
  });

  it("a worsening down-is-better metric is red with an up arrow", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "cancellations", PREV, 1);
      await put(db, "cancellations", W, 3);
    });
    const change = changeAt(ds, metricByKey(ds, "cancellations"), W)!;
    expect(change.arrow).toBe("up");
    expect(change.tone).toBe("bad");
    expect(change.label).toBe("+200.0%");
  });

  it("up-is-better: a rise is green, a fall is red", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "revenue", PREV, 63216);
      await put(db, "revenue", W, 68400);
      await put(db, "enquiries", PREV, 50);
      await put(db, "enquiries", W, 40);
    });
    expect(changeAt(ds, metricByKey(ds, "revenue"), W)).toMatchObject({ arrow: "up", tone: "good", kind: "pct", label: "+8.2%" });
    expect(changeAt(ds, metricByKey(ds, "enquiries"), W)).toMatchObject({ arrow: "down", tone: "bad", label: "−20.0%" });
  });

  it("a missing previous or current week gives no change", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "cancellations", W, 1); // nothing the week before
      await put(db, "revenue", PREV, 60000); // nothing this week
      await put(db, "enquiries", "2026-11-23", 40); // two weeks back does not count as "the week before"
      await put(db, "enquiries", W, 44);
    });
    expect(changeAt(ds, metricByKey(ds, "cancellations"), W)).toBeNull();
    expect(changeAt(ds, metricByKey(ds, "revenue"), W)).toBeNull();
    expect(changeAt(ds, metricByKey(ds, "enquiries"), W)).toBeNull();
  });

  it("percentage metrics change in points", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "weekend_slots_pct", PREV, 68);
      await put(db, "weekend_slots_pct", W, 70.1);
    });
    expect(changeAt(ds, metricByKey(ds, "weekend_slots_pct"), W)).toMatchObject({ kind: "pts", label: "+2.1 pts", arrow: "up", tone: "good" });
  });

  it("works for derived metrics too", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "revenue", PREV, 60000);
      await put(db, "direct_costs", PREV, 18000); // 70.0%
      await put(db, "revenue", W, 60000);
      await put(db, "direct_costs", W, 21000); // 65.0%
    });
    expect(changeAt(ds, metricByKey(ds, "gross_margin_pct"), W)).toMatchObject({ kind: "pts", label: "−5.0 pts", arrow: "down", tone: "bad" });
  });

  it("a change under 0.5% or 0.1 points is neutral", () => {
    const peso = { unit: "peso", direction: "up" } as const;
    const pct = { unit: "percent", direction: "up" } as const;
    expect(compare(peso, 60200, 60000)).toMatchObject({ tone: "neutral", arrow: "up" }); // +0.33%
    expect(compare(peso, 59800, 60000)).toMatchObject({ tone: "neutral", arrow: "down" });
    expect(compare(peso, 60300, 60000)).toMatchObject({ tone: "good" }); // +0.5% exactly is not "smaller than"
    expect(compare(pct, 70.05, 70)).toMatchObject({ tone: "neutral" });
    expect(compare(pct, 70.1, 70)).toMatchObject({ tone: "good" });
    expect(compare(peso, 60000, 60000)).toMatchObject({ tone: "neutral", arrow: "flat", label: "0.0%" });
  });

  it("from zero there is no percentage: the change is shown as a plain difference", () => {
    const count = { unit: "count", direction: "down" } as const;
    expect(compare(count, 2, 0)).toMatchObject({ kind: "abs", label: "+2", arrow: "up", tone: "bad" });
    expect(compare(count, 0, 0)).toMatchObject({ arrow: "flat", tone: "neutral" });
    expect(compare(count, 0, 2)).toMatchObject({ kind: "pct", label: "−100.0%", tone: "good" });
  });
});

describe("versus target", () => {
  const up = { unit: "peso", direction: "up" } as const;
  const down = { unit: "count", direction: "down" } as const;

  it("exactly on target is on target, in both directions", () => {
    expect(versusTarget(up, 60000, 60000)!.onTarget).toBe(true);
    expect(versusTarget(up, 59999, 60000)!.onTarget).toBe(false);
    expect(versusTarget(up, 60001, 60000)!.onTarget).toBe(true);
    expect(versusTarget(down, 1, 1)!.onTarget).toBe(true);
    expect(versusTarget(down, 2, 1)!.onTarget).toBe(false);
    expect(versusTarget(down, 0, 1)!.onTarget).toBe(true);
  });

  it("a down-is-better target of 0 is met by 0 and missed by anything above", () => {
    expect(versusTarget(down, 0, 0)!.onTarget).toBe(true);
    expect(versusTarget(down, 1, 0)!.onTarget).toBe(false);
  });

  it("no value or no target means no verdict", () => {
    expect(versusTarget(up, null, 60000)).toBeNull();
    expect(versusTarget(up, 60000, null)).toBeNull();
  });

  it("labels the bar so it reads correctly for each direction", () => {
    expect(versusTarget(down, 3, 1)!.label).toBe("3 of max 1");
    expect(versusTarget(up, 68400, 60000)!.label).toBe("₱68.4k of ₱60k");
    const bar = versusTarget(down, 3, 1)!;
    expect(bar.fill).toBeCloseTo(1, 10);
    expect(bar.mark).toBeCloseTo(1 / 3, 10);
    expect(versusTarget(up, 30000, 60000)).toMatchObject({ fill: 0.5, mark: 1 });
    // Nothing to divide by when both are zero.
    expect(versusTarget(down, 0, 0)).toMatchObject({ fill: 0, mark: 0 });
  });
});

describe("targets", () => {
  it("uses the week's override when there is one, otherwise the constant, otherwise none", async () => {
    const ds = await dataset(async (db) => {
      await override(db, "revenue", W, 85000);
      await setRule(db, "direct_costs", null, null);
    });
    expect(targetAt(ds, metricByKey(ds, "revenue"), W)).toBe(85000);
    expect(targetAt(ds, metricByKey(ds, "revenue"), PREV)).toBe(60000);
    expect(targetAt(ds, metricByKey(ds, "direct_costs"), W)).toBeNull();
  });
});

describe("reference week", () => {
  it("is the latest week with an entry, no later than the current week", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "revenue", "2026-11-23", 1);
      await put(db, "enquiries", W, 1);
      await put(db, "revenue", "2026-12-21", 1); // should not exist; ignored if it does
    });
    expect(referenceWeek(ds, "2026-12-14")).toBe(W);
    expect(referenceWeek(ds, W)).toBe(W);
    expect(referenceWeek(ds, PREV)).toBe("2026-11-23");
    expect(referenceWeek(ds, "2026-12-21")).toBe("2026-12-21");
  });

  it("can be picked, but only as a Monday that is not in the future", async () => {
    const ds = await dataset(async (db) => {
      await put(db, "revenue", "2026-11-23", 1);
      await put(db, "revenue", W, 1);
    });
    expect(referenceWeek(ds, "2026-12-14", "2026-11-23")).toBe("2026-11-23");
    expect(referenceWeek(ds, "2026-12-14", "2026-11-16")).toBe("2026-11-16"); // an empty week may be looked at
    expect(referenceWeek(ds, "2026-12-14", "2026-11-24")).toBe(W); // not a Monday: ignored
    expect(referenceWeek(ds, "2026-12-14", "2027-01-04")).toBe(W); // future: ignored
    expect(referenceWeek(ds, "2026-12-14", "garbage")).toBe(W);
  });

  it("is nothing when there are no entries", async () => {
    const ds = await dataset(async () => {});
    expect(referenceWeek(ds, "2026-12-14")).toBeNull();
  });
});
