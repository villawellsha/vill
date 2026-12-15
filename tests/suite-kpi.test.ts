// SPEC-07 section 8, test 12 (this app's metrics): each formula in 6.4 against
// figures worked by hand for a seeded week, and the summary line.
import { beforeAll, describe, expect, it } from "vitest";
import { manilaToIso } from "@/lib/dates";
import { createItem } from "@/lib/items";
import { pesosHalfUp, summaryLine, weekKpi } from "@/lib/kpi";
import { setUnitWholeOnly } from "@/lib/settings";
import { applyOrderCancelled, applyOrderPlaced } from "@/lib/shop";
import { postAdjustment, postCount, postReceipt, postUse, saveCountLine, startCount } from "@/lib/stock";
import { suiteRoute } from "@/lib/suite/routes";
import { defineSuite } from "@/lib/suite/suite";
import { ENDPOINTS } from "@/lib/suite-endpoints";
import { suiteDb } from "@/lib/suite-link";
import { fixture, OWNER, STAFF, type Fixture } from "./helpers";
import { runtime, signedRequest, SUITE_ENV } from "./suite-helpers";

const q = (n: number) => Math.round(n * 1000);
/** A Manila wall-clock moment as the UTC timestamp the ledger stores. */
const on = (date: string, time = "10:00:00") => ({ seedAt: manilaToIso(date, time), suite: runtime() });

let f: Fixture;

// The week under test is Monday 7 to Sunday 13 December 2026 (Manila).
beforeAll(async () => {
  f = await fixture();
  await setUnitWholeOnly(f.db, OWNER, f.pc, true);
  const soap = await f.addItem({ name: "Soap", min: q(5) });
  const chlorine = await f.addItem({ name: "Chlorine", unit: f.kg, min: q(8) });
  const glass = await f.addItem({ name: "Glass", kind: "reusable", min: q(55) });
  await f.addItem({ name: "Paper cups", min: 0 }); // nothing on hand: out of stock
  await f.addItem({ name: "Old banner", min: q(3), active: false }); // inactive: never low
  const honey = await createItem(f.db, OWNER, { sku: "HNY-250", name: "Honey", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: q(6), storageNote: null, soldInShop: true }, on("2026-11-30"));

  await postReceipt(f.db, OWNER, { lines: [
    { itemId: soap, qty: q(100), unitCost: 8.5 }, { itemId: chlorine, qty: q(20), unitCost: 285 }, { itemId: honey, qty: q(10), unitCost: 210.25 }, { itemId: glass, qty: q(60), unitCost: 32.5 },
  ] }, on("2026-12-01"));

  // Before the week: counts for nothing.
  await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(10) }] }, on("2026-12-06", "23:59:59"));

  // Monday 00:00:00 sharp is inside the week. 12 soap at 8.50 = 102.00
  await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(12) }] }, on("2026-12-07", "00:00:00"));
  // 1.5 kg chlorine at 285.00 = 427.50
  await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: chlorine, qty: q(1.5) }] }, on("2026-12-09"));
  // Receipt: 18.5 kg at 285 + 10 kg at 300 -> 8272.50 / 28.5 = 290.2632 average
  await postReceipt(f.db, OWNER, { lines: [{ itemId: chlorine, qty: q(10), unitCost: 300 }] }, on("2026-12-10"));
  // 2.25 kg chlorine at 290.2632 = 653.0922 -> 653.09
  await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: chlorine, qty: q(2.25) }] }, on("2026-12-11"));
  // Shop sales: 3 honey at 210.25 = 630.75, then 2 = 420.50; one of the two comes back.
  await applyOrderPlaced(f.db, { code: "BL-2612-0001", lines: [{ sku: "HNY-250", quantity: 3 }] }, on("2026-12-11", "15:00:00"));
  await applyOrderPlaced(f.db, { code: "BL-2612-0002", lines: [{ sku: "HNY-250", quantity: 2 }] }, on("2026-12-12", "09:00:00"));
  await applyOrderCancelled(f.db, { code: "BL-2612-0002", lines: [{ sku: "HNY-250", quantity: 1 }] }, on("2026-12-12", "11:00:00"));
  // Losses: 5 glasses at 32.50 = 162.50; a count variance of -0.4 kg chlorine at 290.2632 = 116.10528 -> 116.11
  await postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-5), reason: "damaged" }, on("2026-12-12", "17:00:00"));
  await postAdjustment(f.db, OWNER, { itemId: soap, qtyDelta: q(2), reason: "found" }, on("2026-12-12", "17:05:00")); // found is not a loss
  const count = await startCount(f.db, STAFF, { scope: "all" }, on("2026-12-12", "18:00:00"));
  await saveCountLine(f.db, count.sessionId, chlorine, q(25.85));
  await postCount(f.db, STAFF, count.sessionId, on("2026-12-12", "18:30:00"));
  // The last second of Sunday is inside the week. 70 soap at 8.50 = 595.00
  await postUse(f.db, STAFF, { purpose: "event", lines: [{ itemId: soap, qty: q(70) }] }, on("2026-12-13", "23:59:59"));

  // The week after (still running in these tests).
  await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(5) }] }, on("2026-12-14", "00:00:00")); // 42.50
  await postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-1), reason: "lost" }, on("2026-12-14", "09:00:00")); // 32.50
  await f.db.run(
    "insert into items (sku, name, category_id, unit_id, kind, min_on_hand, active, created_at) values ('NEW-0001', 'Added on Monday', $1, $2, 'consumable', 0, true, $3)",
    [f.amenities, f.pc, manilaToIso("2026-12-14", "08:00:00")],
  );
});

describe("SPEC-07 test 12: KPI endpoint figures", () => {
  it("whole pesos are rounded half up", () => {
    expect([pesosHalfUp(0), pesosHalfUp(49), pesosHalfUp(50), pesosHalfUp(149), pesosHalfUp(150), pesosHalfUp(250), pesosHalfUp(177759)]).toEqual([0, 0, 1, 1, 2, 3, 1778]);
  });

  it("a finished week matches the hand-worked figures", async () => {
    const answer = await weekKpi(f.db, "2026-12-07", new Date("2026-12-15T04:00:00Z"));
    expect(answer).toEqual({
      week: "2026-12-07",
      complete: true,
      values: {
        // 102.00 + 427.50 + 653.09 + 595.00 = 1,777.59
        direct_costs: 1778,
        // 630.75 + 420.50 = 1,051.25 (the cancelled jar came back as an adjustment, not as a negative use)
        shop_cogs: 1051,
        // 162.50 + 116.11 = 278.61
        losses_value: 279,
        // At the end of Sunday: honey 6 (min 6), glass 55 (min 55), paper cups 0. Soap stood at 10 (min 5).
        low_stock_items: 3,
      },
    });
  });

  it("the week is complete from the first moment of the next Monday, Manila time", async () => {
    expect((await weekKpi(f.db, "2026-12-07", new Date("2026-12-13T15:59:59Z"))).complete).toBe(false);
    expect((await weekKpi(f.db, "2026-12-07", new Date("2026-12-13T16:00:00Z"))).complete).toBe(true);
  });

  it("a running week returns complete: false with the figures so far", async () => {
    expect(await weekKpi(f.db, "2026-12-14", new Date("2026-12-15T04:00:00Z"))).toEqual({
      week: "2026-12-14",
      complete: false,
      // 42.50 and 32.50 both round up; low now: soap 5, honey 6, glass 54, paper cups, the new item.
      values: { direct_costs: 43, shop_cogs: 0, losses_value: 33, low_stock_items: 5 },
    });
  });

  it("a week that has not started has no figures at all: absent, not zero", async () => {
    expect(await weekKpi(f.db, "2026-12-21", new Date("2026-12-15T04:00:00Z"))).toEqual({ week: "2026-12-21", complete: false, values: {} });
  });

  it("the signed endpoint answers kpi only, and only for a Monday", async () => {
    const suite = defineSuite({ app: "stock", version: "0.1.0", db: () => suiteDb(f.db), env: { NODE_ENV: "test", ...SUITE_ENV }, schedule: () => {} });
    const GET = suiteRoute(suite, ENDPOINTS.kpi, ENDPOINTS.kpi.handler);
    const ok = await GET(await signedRequest("kpi", "GET", "/api/suite/kpi?week=2026-12-07"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ week: "2026-12-07", complete: true, values: { direct_costs: 1778, shop_cogs: 1051, losses_value: 279, low_stock_items: 3 } });
    for (const bad of ["?week=2026-12-08", "?week=7-12-2026", "?week=2026-13-40", ""]) {
      const response = await GET(await signedRequest("kpi", "GET", `/api/suite/kpi${bad}`));
      expect(response.status, bad).toBe(400);
      expect(await response.json()).toEqual({ error: "bad_request" });
    }
    expect((await GET(await signedRequest("book", "GET", "/api/suite/kpi?week=2026-12-07"))).status).toBe(401);
    expect((await GET(new Request("https://stock.test/api/suite/kpi?week=2026-12-07"))).status).toBe(401);
  });

  it("the summary line counts items low or out of stock now", async () => {
    expect(await summaryLine(f.db)).toBe("5 items low");
    const suite = defineSuite({ app: "stock", version: "0.1.0", db: () => suiteDb(f.db), env: { NODE_ENV: "test", ...SUITE_ENV }, schedule: () => {} });
    const GET = suiteRoute(suite, ENDPOINTS.summary, ENDPOINTS.summary.handler);
    expect(await (await GET(await signedRequest("kpi", "GET", "/api/suite/summary"))).json()).toEqual({ line: "5 items low" });
    expect((await GET(await signedRequest("shop", "GET", "/api/suite/summary"))).status).toBe(401);

    const empty = await fixture();
    expect(await summaryLine(empty.db)).toBe("");
    const one = await empty.addItem({ name: "Only" });
    expect(one).toBeGreaterThan(0);
    expect(await summaryLine(empty.db)).toBe("1 item low");
  });
});
