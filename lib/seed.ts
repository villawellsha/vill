import { writeTx, type Db } from "./db-core";
import { DEFAULT_SETTINGS } from "./schema";
import { applyOrderAction, placeOrder, saveAdminNotes } from "./orders";
import { SEED_ORDERS, SEED_PRODUCTS } from "./seed-data";
import { setSetting } from "./settings";
import { SUITE_TABLES } from "./suite/schema";

/** Removes every row. The tables stay. */
export async function wipe(db: Db): Promise<void> {
  await db.run(`truncate order_items, orders, variants, products, settings, login_attempts, ${SUITE_TABLES.join(", ")} restart identity cascade`);
}

/** Wipes the store and loads the demo catalogue and settings. */
export async function seedCatalogue(db: Db, now: Date): Promise<void> {
  await writeTx(db, async (t) => {
    await wipe(t);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) await setSetting(t, key, value);
    // The catalogue below is invented. The storefront shows a notice while this is set.
    await setSetting(t, "demo_catalogue", "1");
    for (const [index, p] of SEED_PRODUCTS.entries()) {
      const row = await t.get<{ id: number }>(
        `insert into products (slug, name, category, description, details, how_to_use, price, compare_at, images, featured, active, sort_order, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, ($9::text)::jsonb, $10, true, $11, $12) returning id`,
        [p.slug, p.name, p.category, p.description, p.details, p.howToUse, p.price, p.compareAt ?? null, JSON.stringify(p.images), !!p.featured, index + 1, now.toISOString()],
      );
      if (p.hero) await setSetting(t, "hero_product_id", String(row!.id));
      for (const v of p.variants) {
        await t.run("insert into variants (product_id, name, sku, stock, active) values ($1, $2, $3, $4, true)", [row!.id, v.name, v.sku, v.stock]);
      }
    }
  });
}

const HOUR = 60 * 60 * 1000;

/**
 * Wipes the store and loads the demo data: catalogue, settings and 15 past
 * orders. The orders go through the real order rules, so their codes, totals
 * and snapshots are exactly what a checkout would have produced.
 */
export async function seed(db: Db, now = new Date()): Promise<void> {
  await seedCatalogue(db, now);
  const variants = await db.all<{ id: number; sku: string }>("select id, sku from variants");
  const idOf = new Map(variants.map((v) => [v.sku, v.id]));
  // Plenty of stock while the past orders are placed; the shelf counts are set afterwards.
  await db.run("update variants set stock = 1000");
  for (const [index, o] of SEED_ORDERS.entries()) {
    const placedAt = new Date(now.getTime() - o.daysAgo * 24 * HOUR - o.hour * HOUR - 20 * 60 * 1000);
    const result = await placeOrder(
      db,
      {
        name: o.name,
        mobile: o.mobile,
        province: o.province,
        city: o.city,
        address: o.address,
        notes: o.notes ?? "",
        paymentMethod: o.payment,
        gcashRef: o.gcashRef ?? "",
        items: o.items.map(([sku, qty]) => ({ variantId: idOf.get(sku)!, qty })),
        idempotencyKey: `seed-order-${String(index + 1).padStart(6, "0")}`,
      },
      placedAt,
    );
    if (!result.ok) throw new Error(`Seed order ${index + 1} was rejected: ${result.message}`);
    let at = placedAt.getTime();
    for (const action of o.then) {
      // Each step happens some hours after the one before, never in the future.
      at = Math.min(at + 9 * HOUR, now.getTime());
      await applyOrderAction(db, result.orderId, action, new Date(at));
    }
    if (o.adminNotes) await saveAdminNotes(db, result.orderId, o.adminNotes, new Date(at));
  }
  await writeTx(db, async (t) => {
    for (const p of SEED_PRODUCTS) for (const v of p.variants) await t.run("update variants set stock = $1 where sku = $2", [v.stock, v.sku]);
  });
}
