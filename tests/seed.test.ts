import { describe, expect, it } from "vitest";
import { all, get, openDatabase } from "@/lib/db-core";
import { addDays, manilaDate } from "@/lib/dates";
import { unusedStock } from "@/lib/reports";
import { seed } from "@/lib/seed";
import { checkLedger, lowStockCount } from "@/lib/stock";
import { TODAY } from "./helpers";

describe("17. seed", () => {
  const db = openDatabase(":memory:");
  seed(db, TODAY);

  it("the ledger check passes and exactly 6 items are low", () => {
    expect(checkLedger(db)).toEqual([]);
    expect(lowStockCount(db)).toBe(6);
    const low = all<{ qty: number; kind: string }>(db, "SELECT qty, kind FROM items WHERE active = 1 AND qty <= min_on_hand");
    expect(low.filter((i) => i.qty === 0)).toHaveLength(1);
    expect(low.some((i) => i.kind === "reusable")).toBe(true);
  });

  it("has the shape the spec asks for", () => {
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM items")!.n).toBe(36);
    expect(all(db, "SELECT category_id, COUNT(*) AS n FROM items GROUP BY category_id").map((r) => (r as { n: number }).n)).toEqual([6, 6, 6, 6, 6, 6]);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM suppliers")!.n).toBe(3);
    const span = get<{ first: string; last: string }>(db, "SELECT MIN(created_at) AS first, MAX(created_at) AS last FROM movements")!;
    expect(manilaDate(span.first)).toBe(addDays(TODAY, -60));
    expect(manilaDate(span.last)).toBe(addDays(TODAY, -1));
    expect(all(db, "SELECT DISTINCT purpose FROM movements WHERE type = 'use'")).toHaveLength(6);
    expect(all(db, "SELECT DISTINCT actor FROM movements")).toHaveLength(2);
    expect(all(db, "SELECT DISTINCT actor_name FROM movements").length).toBeGreaterThanOrEqual(3);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM movements WHERE type = 'use' AND ref_no LIKE 'VW-%'")!.n).toBeGreaterThan(0);
    const variances = all<{ qty_delta: number }>(db, "SELECT qty_delta FROM movements WHERE reason = 'count variance'");
    expect(variances.length).toBeGreaterThanOrEqual(3);
    expect(variances.some((v) => v.qty_delta < 0) && variances.some((v) => v.qty_delta > 0)).toBe(true);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM count_sessions WHERE status = 'posted'")!.n).toBe(1);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM movements WHERE type = 'adjust' AND qty_delta = 0")!.n).toBe(1);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM movements WHERE type = 'adjust' AND qty_delta <> 0 AND reason <> 'count variance'")!.n).toBe(2);
    expect(unusedStock(db, TODAY).length).toBeGreaterThanOrEqual(3);
    // Average costs are not all round numbers.
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM items WHERE avg_cost <> ROUND(avg_cost, 0)")!.n).toBeGreaterThan(10);
  });

  it("is deterministic", () => {
    const other = openDatabase(":memory:");
    seed(other, TODAY);
    const dump = (d: typeof db) => JSON.stringify([all(d, "SELECT * FROM items ORDER BY id"), all(d, "SELECT * FROM movements ORDER BY id")]);
    expect(dump(other)).toBe(dump(db));
  });
});
