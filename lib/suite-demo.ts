// SPEC-07 section 7: demo data that agrees with the other five demo databases.
// Everything here is fictional and local-only (scripts/suite-demo.ts refuses a
// production run, and a hosted database unless ALLOW_REMOTE_RESET=1).
//
// The inventory app's demo (/home/user/apps/stock/lib/suite-demo.ts,
// DEMO_SHOP_ITEMS) creates three items flagged "Sold in the shop" that carry
// the SKUs and the seeded stock of three variants of this shop's own seed
// catalogue. This side therefore only marks those three variants as linked;
// their quantities are the ordinary seed's, so inventory's reconciliation page
// starts clean. If either list changes, change the other.
import { writeTx, type Db } from "./db-core";
import { seed } from "./seed";

export const SUITE_DEMO_VARIANTS = [
  { sku: "BL-HNY-250", stock: 38 }, // Wild Forest Honey, 250 g jar
  { sku: "BL-SOP-LAV", stock: 40 }, // Coconut Milk Soap, Lavender
  { sku: "BL-SOP-UNS", stock: 25 }, // Coconut Milk Soap, Unscented
] as const;

/**
 * Loads the ordinary demo seed, then links the three variants. The seed's 15
 * past orders are placed before anything is linked, so no event is queued and
 * nothing has to be delivered. Fails loudly if the seed no longer has these
 * SKUs at these quantities, rather than leaving the two demos out of step.
 */
export async function suiteDemo(db: Db, now = new Date()): Promise<void> {
  await seed(db, now);
  await writeTx(db, async (t) => {
    for (const v of SUITE_DEMO_VARIANTS) {
      // Marked linked from the start; the first read from inventory confirms the marker or clears it.
      const marked = await t.run("update variants set linked = true where sku = $1 and stock = $2", [v.sku, v.stock]);
      if (marked.rowCount !== 1) throw new Error(`Suite demo: the seed has no variant ${v.sku} with stock ${v.stock}.`);
    }
  });
}
