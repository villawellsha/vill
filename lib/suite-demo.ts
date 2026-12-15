// SPEC-07 section 7: demo data that agrees with the other five demo databases.
// Everything here is fictional and local-only (scripts/suite-demo.ts refuses a
// production run, and a hosted database unless ALLOW_REMOTE_RESET=1).
//
// Three shop variants carry the SKUs of three items in the inventory app's own
// seed (/home/user/apps/stock/lib/seed.ts), with the quantities that seed ends
// with, so inventory's reconciliation page starts clean once it flags the same
// three items "Sold in the shop":
//
//   AMN-0006  Cotton Buds Pack  60 packs   (never used in inventory's seed)
//   CLN-0006  Scrub Sponge      36 pieces  (never used in inventory's seed)
//   KIT-0006  Tea Bags          10 boxes   (12 opening + 6 received − 8 used; fixed random seed)
import { writeTx, type Db } from "./db-core";
import { seed } from "./seed";

export const SUITE_DEMO_PRODUCT = {
  slug: "demo-stockroom-items",
  name: "Stockroom Items (demo)",
  category: "Demo",
  description: "Made-up demo product. Its three variants stand for three items kept in the inventory system, so a sale here can be seen there. Not a real product.",
  price: 50,
};

export const SUITE_DEMO_VARIANTS = [
  { name: "Cotton Buds Pack", sku: "AMN-0006", stock: 60 },
  { name: "Scrub Sponge", sku: "CLN-0006", stock: 36 },
  { name: "Tea Bags", sku: "KIT-0006", stock: 10 },
] as const;

/**
 * Loads the ordinary demo seed, then adds one product whose three variants are
 * linked to inventory. The seed's 15 past orders are placed before the linked
 * variants exist, so no event is queued and nothing has to be delivered.
 */
export async function suiteDemo(db: Db, now = new Date()): Promise<void> {
  await seed(db, now);
  await writeTx(db, async (t) => {
    const top = await t.get<{ top: number }>("select coalesce(max(sort_order), 0)::int as top from products");
    const product = await t.get<{ id: number }>(
      `insert into products (slug, name, category, description, price, images, featured, active, sort_order, created_at)
       values ($1, $2, $3, $4, $5, '[]'::jsonb, false, true, $6, $7) returning id`,
      [SUITE_DEMO_PRODUCT.slug, SUITE_DEMO_PRODUCT.name, SUITE_DEMO_PRODUCT.category, SUITE_DEMO_PRODUCT.description, SUITE_DEMO_PRODUCT.price, (top?.top ?? 0) + 1, now.toISOString()],
    );
    for (const v of SUITE_DEMO_VARIANTS) {
      // Marked linked from the start; the first read from inventory confirms the marker or clears it.
      await t.run("insert into variants (product_id, name, sku, stock, active, linked) values ($1, $2, $3, $4, true, true)", [product!.id, v.name, v.sku, v.stock]);
    }
  });
}
