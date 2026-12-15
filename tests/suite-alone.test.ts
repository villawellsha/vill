// SPEC-07 test 15, "standing alone": with every SUITE_URL_* unset the shop
// behaves exactly as its own spec says and makes no outbound request. The
// original test files run unchanged beside this one; here the pieces every
// page and action is built from are run with the global fetch replaced by a
// trap, so any outbound request fails the test. Written before the code.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getProductBySlug, listProducts } from "@/lib/catalog";
import { applyOrderAction, getDashboard, listOrders, placeOrder } from "@/lib/orders";
import { getAdminProduct, listAdminProducts, saveProduct } from "@/lib/products-admin";
import { seed } from "@/lib/seed";
import { shopRuntime, suiteDb } from "@/lib/suite-core";
import { summaryLine, weekKpi } from "@/lib/suite-kpi";
import { linkedVariants, refreshLinks } from "@/lib/suite-links";
import { SUITE_APPS } from "@/lib/suite/types";
import { defineSuite } from "@/lib/suite/suite";
import { addProduct, checkout, count, stockOf, testDb } from "./helpers";
import { SECRET, SESSION_SECRET } from "./suite-helpers";

const t = testDb();
let requests: string[];

beforeEach(() => {
  requests = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    requests.push(String(input));
    throw new Error("No outbound request is allowed in this test.");
  });
  for (const app of SUITE_APPS) vi.stubEnv(`SUITE_URL_${app.toUpperCase()}`, "");
  vi.stubEnv("SUITE_SECRET", SECRET);
  vi.stubEnv("SUITE_SESSION_SECRET", SESSION_SECRET);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("standing alone (test 15)", () => {
  it("orders, cancellations and product edits queue nothing and call nobody", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 5 }] });
    // Even a variant left marked as linked from an earlier time is treated as a plain one.
    await t.db.run("update variants set linked = true, stock_url = 'https://stock.test/items/1' where id = $1", [p.variantIds[0]]);
    const placed = await placeOrder(t.db, checkout([{ variantId: p.variantIds[0], qty: 2 }]));
    if (!placed.ok) throw new Error(placed.message);
    expect(await stockOf(t.db, p.variantIds[0])).toBe(3);
    await applyOrderAction(t.db, placed.orderId, "cancel");
    expect(await stockOf(t.db, p.variantIds[0])).toBe(5);
    const product = (await getAdminProduct(t.db, p.id))!;
    expect(product.variants[0].linked).toBe(false);
    await saveProduct(t.db, { ...product, variants: product.variants.map((v) => ({ ...v, stock: 9, stockWas: v.stock })) });
    expect(await stockOf(t.db, p.variantIds[0])).toBe(9);
    expect(await count(t.db, "suite_outbox")).toBe(0);
    expect(requests).toEqual([]);
  });

  it("the whole demo seed (15 orders through the real order rules) queues nothing and calls nobody", async () => {
    await seed(t.db);
    expect(await count(t.db, "orders")).toBe(15);
    expect(await count(t.db, "suite_outbox")).toBe(0);
    expect(requests).toEqual([]);
  });

  it("what the storefront and admin pages read makes no request", async () => {
    await seed(t.db);
    const products = await listProducts(t.db);
    await getProductBySlug(t.db, products[0].slug);
    await getDashboard(t.db);
    await listOrders(t.db);
    await listAdminProducts(t.db);
    await summaryLine(t.db);
    await weekKpi(t.db, "2026-12-07");
    expect(await linkedVariants(t.db)).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("the link refresh, the status page, a delivery run, Retry and Send test make no request", async () => {
    const rt = shopRuntime();
    expect(await refreshLinks(t.db, rt)).toMatchObject({ on: false });
    const suite = defineSuite({ app: "shop", version: "0.0.0", db: () => suiteDb(t.db) });
    const status = await suite.status({ check: true });
    expect(status.neighbours).toEqual([]);
    expect(await suite.drain()).toMatchObject({ sent: 0 });
    expect((await suite.retryNow()).requeued).toBe(0);
    expect((await suite.sendTest("stock")).ok).toBe(false);
    expect(await suite.failedEvents()).toBe(0);
    expect(await suite.read("stock", "/api/suite/items?sellable=1")).toEqual({ data: null, asOf: null, stale: false });
    expect(await suite.enterUrl({ role: "owner", name: "X", target: "shop" })).toBeNull();
    expect(requests).toEqual([]);
  });
});
