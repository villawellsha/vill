import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db-core";
import { addDays, manilaDate } from "@/lib/dates";
import { unusedStock } from "@/lib/reports";
import { seed } from "@/lib/seed";
import { checkLedger, lowStockCount } from "@/lib/stock";
import { emptyDb, TODAY } from "./helpers";

const dump = async (d: Db) =>
  JSON.stringify([
    await d.all("select * from items order by id"),
    await d.all("select * from movements order by id"),
    await d.all("select * from count_lines order by id"),
  ]);

describe("17. seed", () => {
  let db: Db;
  let first = "";
  const n = async (sql: string) => (await db.get<{ n: number }>(`select count(*)::int as n from ${sql}`))!.n;

  beforeAll(async () => {
    // Seed once, keep a dump, then seed a fresh schema again: the second run is the one inspected.
    db = await emptyDb();
    await seed(db, TODAY);
    first = await dump(db);
    db = await emptyDb();
    await seed(db, TODAY);
  }, 120_000);

  it("is deterministic", async () => {
    expect(await dump(db)).toBe(first);
  });

  it("the ledger check passes and exactly 6 items are low", async () => {
    expect(await checkLedger(db)).toEqual([]);
    expect(await lowStockCount(db)).toBe(6);
    const low = await db.all<{ qty: number; kind: string }>("select qty, kind from items where active and qty <= min_on_hand");
    expect(low.filter((i) => i.qty === 0)).toHaveLength(1);
    expect(low.some((i) => i.kind === "reusable")).toBe(true);
  });

  it("has the shape the spec asks for", async () => {
    expect(await n("items")).toBe(36);
    expect((await db.all<{ n: number }>("select count(*)::int as n from items group by category_id")).map((r) => r.n)).toEqual([6, 6, 6, 6, 6, 6]);
    expect(await n("suppliers")).toBe(3);
    const span = (await db.get<{ first: string; last: string }>("select min(created_at) as first, max(created_at) as last from movements"))!;
    expect(manilaDate(span.first)).toBe(addDays(TODAY, -60));
    expect(manilaDate(span.last)).toBe(addDays(TODAY, -1));
    expect(await db.all("select distinct purpose from movements where type = 'use'")).toHaveLength(6);
    expect(await db.all("select distinct actor from movements")).toHaveLength(2);
    expect((await db.all("select distinct actor_name from movements")).length).toBeGreaterThanOrEqual(3);
    expect(await n("movements where type = 'use' and ref_no like 'VW-%'")).toBeGreaterThan(0);
    const variances = await db.all<{ qty_delta: number }>("select qty_delta from movements where reason = 'count variance'");
    expect(variances.length).toBeGreaterThanOrEqual(3);
    expect(variances.some((v) => v.qty_delta < 0) && variances.some((v) => v.qty_delta > 0)).toBe(true);
    expect(await n("count_sessions where status = 'posted'")).toBe(1);
    expect(await n("movements where type = 'adjust' and qty_delta = 0")).toBe(1);
    expect(await n("movements where type = 'adjust' and qty_delta <> 0 and reason <> 'count variance'")).toBe(2);
    expect((await unusedStock(db, TODAY)).length).toBeGreaterThanOrEqual(3);
    // Every item has an opening receipt, and average costs are not all round numbers.
    expect(await n("(select distinct item_id from movements where ref_no = 'OPENING') o")).toBe(36);
    expect(await n("items where avg_cost <> round(avg_cost::numeric, 0)")).toBeGreaterThan(10);
  });
});
