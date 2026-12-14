import { writeTx, type Db } from "./db-core";
import { DEFAULT_SETTINGS } from "./schema";
import { SEED_PRODUCTS } from "./seed-data";
import { setSetting } from "./settings";

/** Removes every row. The tables stay. */
export async function wipe(db: Db): Promise<void> {
  await db.run("truncate order_items, orders, variants, products, settings, login_attempts restart identity cascade");
}

/** Wipes the store and loads the demo catalogue and settings. */
export async function seedCatalogue(db: Db, now: Date): Promise<void> {
  await writeTx(db, async (t) => {
    await wipe(t);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) await setSetting(t, key, value);
    for (const [index, p] of SEED_PRODUCTS.entries()) {
      const row = await t.get<{ id: number }>(
        `insert into products (slug, name, category, description, details, how_to_use, price, compare_at, images, featured, active, sort_order, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, true, $11, $12) returning id`,
        [p.slug, p.name, p.category, p.description, p.details, p.howToUse, p.price, p.compareAt ?? null, JSON.stringify(p.images), !!p.featured, index + 1, now.toISOString()],
      );
      if (p.hero) await setSetting(t, "hero_product_id", String(row!.id));
      for (const v of p.variants) {
        await t.run("insert into variants (product_id, name, sku, stock, active) values ($1, $2, $3, $4, true)", [row!.id, v.name, v.sku, v.stock]);
      }
    }
  });
}

export async function seed(db: Db, now = new Date()): Promise<void> {
  await seedCatalogue(db, now);
}
