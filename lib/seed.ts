import { run, transaction, type Db } from "./db-core";
import { DEFAULT_SETTINGS } from "./schema";
import { SEED_PRODUCTS } from "./seed-data";
import { setSetting } from "./settings";

/** Removes every row. The tables stay. */
export function wipe(db: Db) {
  for (const table of ["order_items", "orders", "variants", "products", "settings"]) db.exec(`DELETE FROM ${table}`);
}

/** Wipes the store and loads the demo catalogue and settings. */
export function seed(db: Db, now = new Date()) {
  transaction(db, () => {
    wipe(db);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) setSetting(db, key, value);
    SEED_PRODUCTS.forEach((p, index) => {
      const id = run(
        db,
        `INSERT INTO products (slug, name, category, description, details, how_to_use, price, compare_at, images, featured, active, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        p.slug, p.name, p.category, p.description, p.details, p.howToUse, p.price, p.compareAt ?? null,
        JSON.stringify(p.images), p.featured ? 1 : 0, index + 1, now.toISOString(),
      ).id;
      if (p.hero) setSetting(db, "hero_product_id", String(id));
      for (const v of p.variants) run(db, "INSERT INTO variants (product_id, name, sku, stock, active) VALUES (?, ?, ?, ?, 1)", id, v.name, v.sku, v.stock);
    });
  });
}
