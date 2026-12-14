import { beforeEach, describe, expect, it } from "vitest";
import { getDashboard, listOrders } from "@/lib/orders";
import { seed } from "@/lib/seed";
import { getSettings } from "@/lib/settings";
import { orderTotals } from "@/lib/shipping";
import { count, testDb } from "./helpers";

const t = testDb();
const NOW = new Date("2026-12-14T06:00:00Z"); // 2 PM in Manila

describe("seed (spec section 7)", () => {
  beforeEach(() => seed(t.db, NOW));

  it("loads 12 products in 3 categories, 4 featured, one hero", async () => {
    expect(await count(t.db, "products")).toBe(12);
    const categories = await t.db.all<{ category: string; n: number }>("select category, count(*)::int as n from products group by category");
    expect(categories).toHaveLength(3);
    expect((await t.db.get<{ n: number }>("select count(*)::int as n from products where featured"))!.n).toBe(4);
    expect((await t.db.get<{ n: number }>("select count(*)::int as n from products where compare_at is not null"))!.n).toBeGreaterThan(1);
    const settings = await getSettings(t.db);
    expect(await t.db.get("select 1 as ok from products where id = $1", [settings.heroProductId])).toBeTruthy();
  });

  it("has low-stock variants, a sold-out variant and one fully sold-out product", async () => {
    const perProduct = await t.db.all<{ total: number; zeros: number; n: number }>(
      "select sum(stock)::int as total, count(*) filter (where stock = 0)::int as zeros, count(*)::int as n from variants group by product_id",
    );
    expect(perProduct.filter((p) => p.total === 0)).toHaveLength(1);
    expect(perProduct.filter((p) => p.zeros > 0 && p.total > 0).length).toBeGreaterThanOrEqual(1);
    expect((await t.db.get<{ n: number }>("select count(*)::int as n from variants where stock between 1 and 5"))!.n).toBeGreaterThanOrEqual(2);
    expect(perProduct.filter((p) => p.n >= 2).length).toBeGreaterThan(6);
  });

  it("loads the placeholder settings", async () => {
    expect(await getSettings(t.db)).toMatchObject({
      freeShippingThreshold: 1500,
      shippingFee: { ncr: 100, luzon: 150, vismin: 200 },
      gcashNumber: "0917 000 0000",
      lowStockThreshold: 5,
    });
  });

  it("loads 15 orders over the last 30 days that follow the totals rules", async () => {
    const orders = await listOrders(t.db);
    const rates = await getSettings(t.db);
    expect(orders).toHaveLength(15);
    for (const status of ["new", "confirmed", "shipped", "delivered", "cancelled"]) expect(orders.some((o) => o.status === status), status).toBe(true);
    for (const method of ["cod", "gcash"]) expect(orders.some((o) => o.payment_method === method)).toBe(true);
    for (const group of ["ncr", "luzon", "vismin"]) expect(orders.some((o) => o.region_group === group)).toBe(true);
    expect(orders.some((o) => o.shipping_fee === 0)).toBe(true);
    expect(orders.some((o) => o.shipping_fee > 0)).toBe(true);
    for (const o of orders) {
      const items = await t.db.all<{ price_snapshot: number; qty: number }>("select price_snapshot, qty from order_items where order_id = $1", [o.id]);
      const subtotal = items.reduce((sum, i) => sum + i.price_snapshot * i.qty, 0);
      expect({ subtotal: o.subtotal, shippingFee: o.shipping_fee, total: o.total }, o.code).toEqual(orderTotals(subtotal, o.region_group, rates));
      expect(o.code).toMatch(/^BL-\d{4}-\d{4}$/);
      expect(o.payment_method === "gcash" ? !!o.gcash_ref : o.gcash_ref === null, o.code).toBe(true);
      const age = NOW.getTime() - new Date(o.created_at).getTime();
      expect(age).toBeGreaterThan(0);
      expect(age).toBeLessThan(30 * 24 * 60 * 60 * 1000);
      expect(new Date(o.updated_at).getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
    expect(new Set(orders.map((o) => o.code)).size).toBe(15);
  });

  it("can be run again and gives the same store", async () => {
    await seed(t.db, NOW);
    expect(await count(t.db, "products")).toBe(12);
    expect(await count(t.db, "orders")).toBe(15);
  });

  it("feeds the dashboard: today's orders, revenue without cancelled, new count, low stock", async () => {
    const d = await getDashboard(t.db, NOW);
    expect(d.day).toBe("2026-12-14");
    expect(d.todayOrders.length).toBeGreaterThanOrEqual(1);
    expect(d.todayRevenue).toBe(d.todayOrders.filter((o) => o.status !== "cancelled").reduce((s, o) => s + o.total, 0));
    expect(d.newCount).toBe(2);
    expect(d.lowStock.every((v) => v.stock <= 5)).toBe(true);
    expect(d.lowStock.length).toBeGreaterThanOrEqual(5);
    await t.db.run("update orders set status = 'cancelled'");
    expect((await getDashboard(t.db, NOW)).todayRevenue).toBe(0);
  });
});
