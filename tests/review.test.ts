import { describe, expect, it } from "vitest";
import { buildReview, changeSentence } from "@/lib/kpi/review";
import { compare, loadDataset } from "@/lib/kpi/series";
import { seed } from "@/lib/seed";
import { freshDb, put } from "./helpers";

describe("review sentences", () => {
  const revenue = { name: "Booking revenue", unit: "peso", direction: "up" } as const;
  const cancellations = { name: "Cancellations", unit: "count", direction: "down" } as const;
  const margin = { name: "Gross margin", unit: "percent", direction: "up" } as const;

  it("matches the example in the spec", () => {
    expect(changeSentence(revenue, 68400, compare(revenue, 68400, 63216)!, 60000)).toBe("Booking revenue rose 8.2% to ₱68,400, above the ₱60,000 target");
  });

  it("reads correctly below target, in points, and for down-is-better metrics", () => {
    expect(changeSentence(revenue, 50000, compare(revenue, 50000, 62500)!, 60000)).toBe("Booking revenue fell 20.0% to ₱50,000, below the ₱60,000 target");
    expect(changeSentence(revenue, 60000, compare(revenue, 60000, 50000)!, 60000)).toBe("Booking revenue rose 20.0% to ₱60,000, on the ₱60,000 target");
    expect(changeSentence(margin, 61.6, compare(margin, 61.6, 62.9)!, 65)).toBe("Gross margin fell 1.3 pts to 61.6%, below the 65% target");
    expect(changeSentence(cancellations, 1, compare(cancellations, 1, 3)!, 1)).toBe("Cancellations fell 66.7% to 1, within the limit of 1");
    expect(changeSentence(cancellations, 3, compare(cancellations, 3, 2)!, 1)).toBe("Cancellations rose 50.0% to 3, over the limit of 1");
    expect(changeSentence(cancellations, 2, compare(cancellations, 2, 0)!, null)).toBe("Cancellations rose by 2 to 2");
  });
});

describe("review of the seeded reference week", () => {
  it("has a headline, ranked changes, alarms, a cleared alarm and no missing data", async () => {
    const db = await freshDb();
    await seed(db, "2026-12-14");
    const review = buildReview(await loadDataset(db), "2026-12-07");
    expect(review.headline).toBe("4 of 5 scorecard metrics are on target and 2 alarms are active.");
    expect(review.alarms.map((a) => [a.text, a.isNew])).toEqual([
      ["Gross margin 3 weeks below 65%", true],
      ["Cancellations 4 weeks above 1", false],
    ]);
    expect(review.cleared.map((c) => c.text)).toEqual(["New enquiries is back on target at 49 (target 40)"]);
    // Overdue balances went from 1 to 0 (−100%), the biggest move; enquiries are next.
    expect(review.improved[0].text).toBe("Overdue balances fell 100.0% to 0, within the limit of 0");
    expect(review.improved[1].text).toBe("New enquiries rose 32.4% to 49, above the 40 target");
    expect(review.worse.map((l) => l.key)).toContain("revenue");
    // Ranked by size of change: each list is sorted, biggest first.
    for (const list of [review.improved, review.worse]) {
      const sizes = list.map((l) => l.size);
      expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    }
    // Nothing is in both lists, and unchanged metrics are in neither.
    const improved = new Set(review.improved.map((l) => l.key));
    expect(review.worse.some((l) => improved.has(l.key))).toBe(false);
    expect(improved.has("cancellations")).toBe(false); // 2 and 2: no change
    expect(review.missing).toEqual([]);
    expect(review.note).toBeNull();
    expect(review.scorecard).toHaveLength(5);
  });

  it("carries the owner's note and the missing data for its week", async () => {
    const db = await freshDb();
    await seed(db, "2026-12-14");
    const ds = await loadDataset(db);
    expect(buildReview(ds, "2026-11-30").note).toBe("Launched FB ads");
    // Seed week 14 (21 September) has no weekend-slots figure.
    expect(buildReview(ds, "2026-09-21").missing.map((n) => n.text)).toEqual(["No data for Weekend slots booked this week"]);
  });

  it("copes with a week that has almost nothing", async () => {
    const db = await freshDb();
    await put(db, "revenue", "2026-12-07", 61000);
    const review = buildReview(await loadDataset(db), "2026-12-07");
    expect(review.headline).toBe("1 of 5 scorecard metrics is on target (4 have no data) and no alarms are active.");
    expect(review.improved).toEqual([]);
    expect(review.worse).toEqual([]);
    expect(review.missing.length).toBeGreaterThan(5);
  });
});
