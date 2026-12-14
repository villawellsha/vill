import { afterAll, beforeAll, beforeEach } from "vitest";
import type { Db } from "@/lib/db-core";
import { openPglite } from "@/lib/db-pglite";
import { migrate } from "@/lib/schema";
import { wipe } from "@/lib/seed";

/**
 * One in-memory Postgres (PGlite) per test file, emptied before every test.
 * Use as `const t = testDb();` then `t.db` inside tests.
 */
export function testDb(): { db: Db } {
  const holder = {} as { db: Db };
  let close: () => Promise<void> = async () => {};
  beforeAll(async () => {
    const opened = await openPglite("shop");
    await migrate(opened.db, "shop");
    holder.db = opened.db;
    close = opened.close;
  }, 60_000);
  beforeEach(async () => {
    await wipe(holder.db);
    await migrate(holder.db, "shop");
  });
  afterAll(() => close());
  return holder;
}

export const count = async (db: Db, table: string) => (await db.get<{ n: number }>(`select count(*)::int as n from ${table}`))!.n;

let serial = 0;

/** Inserts an active product with the given variants; returns their ids in order. */
export async function addProduct(
  db: Db,
  over: Partial<{ name: string; price: number; category: string; active: boolean; variants: { name?: string; stock: number; active?: boolean }[] }> = {},
): Promise<{ id: number; variantIds: number[] }> {
  serial += 1;
  const p = { name: `Product ${serial}`, price: 450, category: "Pantry", active: true, variants: [{ name: "Standard", stock: 10 }], ...over };
  const row = await db.get<{ id: number }>(
    "insert into products (slug, name, category, price, active, created_at) values ($1, $2, $3, $4, $5, $6) returning id",
    [`product-${serial}`, p.name, p.category, p.price, p.active, new Date().toISOString()],
  );
  const variantIds: number[] = [];
  for (const v of p.variants) {
    const created = await db.get<{ id: number }>(
      "insert into variants (product_id, name, sku, stock, active) values ($1, $2, $3, $4, $5) returning id",
      [row!.id, v.name ?? "Standard", `SKU-${serial}-${variantIds.length}`, v.stock, v.active ?? true],
    );
    variantIds.push(created!.id);
  }
  return { id: row!.id, variantIds };
}

/** A valid checkout submission for Metro Manila, cash on delivery. */
export function checkout(items: { variantId: number; qty: number }[], over: Record<string, unknown> = {}) {
  serial += 1;
  return {
    name: "Juana Dela Cruz",
    mobile: "0917 123 4567",
    province: "metro-manila",
    city: "Quezon City",
    address: "12 Mabini St, Brgy. Uno",
    notes: "",
    paymentMethod: "cod",
    gcashRef: "",
    items,
    idempotencyKey: `test-key-${String(serial).padStart(8, "0")}`,
    ...over,
  };
}

export const stockOf = async (db: Db, variantId: number) => (await db.get<{ stock: number }>("select stock from variants where id = $1", [variantId]))!.stock;
