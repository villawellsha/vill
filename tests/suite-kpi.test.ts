// SPEC-07 section 6.4, the shop's two metrics (test 12), and the launcher's
// one-line summary. Written before the code. Figures are worked by hand below.
import { beforeEach, describe, expect, it } from "vitest";
import { applyOrderAction, placeOrder } from "@/lib/orders";
import { saveSettings } from "@/lib/settings";
import { summaryLine, weekKpi } from "@/lib/suite-kpi";
import { kpiRoute, summaryRoute } from "@/lib/suite-routes";
import { addProduct, checkout, testDb } from "./helpers";
import { linkedEnv, shopSuite, signedRequest, stubNetwork, type Network } from "./suite-helpers";

const t = testDb();
let net: Network;
beforeEach(() => {
  net = stubNetwork();
});

// The week of Monday 7 December 2026, Manila time, runs from
// 2026-12-06T16:00:00Z (Monday 00:00) to 2026-12-13T16:00:00Z (next Monday 00:00).
const WEEK = "2026-12-07";
const AFTER = new Date("2026-12-15T02:00:00.000Z");

/**
 * Honey ₱450 and soap ₱180. Shipping is ₱100 in Metro Manila, free from ₱1,500.
 *
 *   when (Manila)            items              subtotal  shipping  status      in the week?
 *   Sun 6 Dec 23:59          1 honey                 450       100  new         no (the week before)
 *   Mon 7 Dec 00:00          2 honey                 900       100  delivered   yes
 *   Wed 9 Dec 14:30          1 honey + 3 soap        990       100  new         yes
 *   Thu 10 Dec 09:00         4 honey               1,800         0  cancelled   no (cancelled)
 *   Sun 13 Dec 23:59         1 soap                  180       100  confirmed   yes
 *   Mon 14 Dec 00:00         5 soap                  900       100  new         no (the week after)
 *
 * shop_revenue = 900 + 990 + 180 = 2,070 (subtotals: shipping is not revenue of the goods)
 * shop_orders  = 3
 */
async function seededWeek() {
  await saveSettings(t.db, { free_shipping_threshold: "1500", gcash_number: "0917 000 0000", gcash_name: "Test", shipping_fee_ncr: "100", shipping_fee_luzon: "150", shipping_fee_vismin: "200", low_stock_threshold: "5" });
  const honey = (await addProduct(t.db, { price: 450, variants: [{ stock: 100 }] })).variantIds[0];
  const soap = (await addProduct(t.db, { price: 180, variants: [{ stock: 100 }] })).variantIds[0];
  const place = async (at: string, items: { variantId: number; qty: number }[]) => {
    const placed = await placeOrder(t.db, checkout(items), new Date(at));
    if (!placed.ok) throw new Error(placed.message);
    return placed.orderId;
  };
  await place("2026-12-06T15:59:59.000Z", [{ variantId: honey, qty: 1 }]);
  const delivered = await place("2026-12-06T16:00:00.000Z", [{ variantId: honey, qty: 2 }]);
  for (const step of ["confirm", "ship", "deliver"] as const) await applyOrderAction(t.db, delivered, step, new Date("2026-12-08T02:00:00.000Z"));
  await place("2026-12-09T06:30:00.000Z", [{ variantId: honey, qty: 1 }, { variantId: soap, qty: 3 }]);
  const cancelled = await place("2026-12-10T01:00:00.000Z", [{ variantId: honey, qty: 4 }]);
  // Cancelled the week after: it still does not count in the week it was placed.
  await applyOrderAction(t.db, cancelled, "cancel", new Date("2026-12-14T03:00:00.000Z"));
  const confirmed = await place("2026-12-13T15:59:59.000Z", [{ variantId: soap, qty: 1 }]);
  await applyOrderAction(t.db, confirmed, "confirm", new Date("2026-12-14T03:00:00.000Z"));
  await place("2026-12-13T16:00:00.000Z", [{ variantId: soap, qty: 5 }]);
}

describe("weekly figures for the dashboard (test 12)", () => {
  it("shop_revenue and shop_orders match the hand-worked week", async () => {
    await seededWeek();
    expect(await weekKpi(t.db, WEEK, AFTER)).toEqual({ week: WEEK, complete: true, values: { shop_revenue: 2070, shop_orders: 3 } });
  });

  it("the neighbouring weeks count only their own orders", async () => {
    await seededWeek();
    expect((await weekKpi(t.db, "2026-11-30", AFTER))!.values).toEqual({ shop_revenue: 450, shop_orders: 1 });
    expect(await weekKpi(t.db, "2026-12-14", AFTER)).toEqual({ week: "2026-12-14", complete: false, values: { shop_revenue: 900, shop_orders: 1 } });
  });

  it("a week is complete only once the next Monday has begun in Manila", async () => {
    expect((await weekKpi(t.db, WEEK, new Date("2026-12-13T15:59:59.000Z")))!.complete).toBe(false);
    expect((await weekKpi(t.db, WEEK, new Date("2026-12-13T16:00:00.000Z")))!.complete).toBe(true);
  });

  it("a week with no orders is a real zero, since the shop can always count its own orders", async () => {
    expect(await weekKpi(t.db, WEEK, AFTER)).toEqual({ week: WEEK, complete: true, values: { shop_revenue: 0, shop_orders: 0 } });
  });

  it("refuses a week that is not a Monday, or not a date", async () => {
    for (const bad of ["2026-12-08", "2026-12-13", "2026-13-01", "2026-02-30", "07-12-2026", "", "monday"]) expect(await weekKpi(t.db, bad, AFTER)).toBeNull();
  });
});

describe("GET /api/suite/kpi and /api/suite/summary", () => {
  const routes = () => shopSuite(() => t.db, linkedEnv(), net, () => AFTER).suite;
  const ask = (caller: "kpi" | "stock", path: string) => signedRequest(caller, "GET", path, "", linkedEnv(), () => AFTER);

  it("answers the dashboard with the contract's shape", async () => {
    await seededWeek();
    const response = await kpiRoute(routes())(await ask("kpi", `/api/suite/kpi?week=${WEEK}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ week: WEEK, complete: true, values: { shop_revenue: 2070, shop_orders: 3 } });
  });

  it("answers 400 for a week that is not a Monday or is missing", async () => {
    for (const path of ["/api/suite/kpi?week=2026-12-08", "/api/suite/kpi", "/api/suite/kpi?week=abc"]) {
      const response = await kpiRoute(routes())(await ask("kpi", path));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "bad_request" });
    }
  });

  it("answers only the dashboard, and nothing without a signature", async () => {
    expect((await kpiRoute(routes())(await ask("stock", `/api/suite/kpi?week=${WEEK}`))).status).toBe(401);
    expect((await kpiRoute(routes())(new Request(`https://shop.test/api/suite/kpi?week=${WEEK}`))).status).toBe(401);
    expect((await summaryRoute(routes())(await ask("stock", "/api/suite/summary"))).status).toBe(401);
    expect((await summaryRoute(routes())(new Request("https://shop.test/api/suite/summary"))).status).toBe(401);
  });

  it("the summary line counts orders not yet shipped, and is empty when there are none", async () => {
    expect(await summaryLine(t.db)).toBe("");
    await seededWeek();
    // Not yet shipped: Sun 6 Dec (new), Wed 9 Dec (new), Sun 13 Dec (confirmed), Mon 14 Dec (new) = 4.
    expect(await summaryLine(t.db)).toBe("4 orders to pack");
    const response = await summaryRoute(routes())(await ask("kpi", "/api/suite/summary"));
    expect(await response.json()).toEqual({ line: "4 orders to pack" });
  });

  it("says one order in the singular", async () => {
    const v = (await addProduct(t.db, { variants: [{ stock: 5 }] })).variantIds[0];
    await placeOrder(t.db, checkout([{ variantId: v, qty: 1 }]));
    expect(await summaryLine(t.db)).toBe("1 order to pack");
  });
});
