// Creating and editing products and their variants from the admin. Server side only.
import { z } from "zod";
import { imageList } from "./catalog";
import { RuleError, writeTx, type Db } from "./db-core";
import { setSetting } from "./settings";
import { shopRuntime, stockLinkOn } from "./suite-core";
import type { SuiteRuntime } from "./suite/types";

export const slugify = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

const whole = (label: string, max: number) => z.number(`${label}: enter a whole number.`).int(`${label}: enter a whole number.`).min(0, `${label} cannot be negative.`).max(max, `${label} is too large.`);

export const productSchema = z
  .object({
    id: z.number().int().positive().nullable(),
    name: z.string().trim().min(1, "Name is required.").max(120, "Name is too long."),
    slug: z.string().trim().min(1, "Slug is required.").max(80, "Slug is too long.").regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug: use lower-case letters, numbers and hyphens only, like wild-forest-honey."),
    category: z.string().trim().min(1, "Category is required.").max(60, "Category is too long."),
    description: z.string().trim().max(2000, "Description is too long."),
    details: z.string().trim().max(4000, "Details are too long."),
    howToUse: z.string().trim().max(4000, "How to use is too long."),
    price: whole("Price", 1_000_000).min(1, "Price must be at least ₱1."),
    compareAt: whole("Compare-at price", 1_000_000).nullable(),
    images: z
      .array(z.string().trim().max(500, "An image URL is too long.").refine((v) => /^https:\/\/[^\s]+$/.test(v), "Image URLs must start with https://"))
      .max(12, "Twelve images at most."),
    featured: z.boolean(),
    active: z.boolean(),
    hero: z.boolean(),
    variants: z
      .array(
        z.object({
          id: z.number().int().positive().nullable(),
          name: z.string().trim().min(1, "Every variant needs a name.").max(60, "A variant name is too long."),
          sku: z.string().trim().max(40, "A SKU is too long."),
          stock: whole("Stock", 100_000),
          /** The stock the editor was showing when the form was opened, if known. */
          stockWas: whole("Stock", 100_000).nullable().optional(),
          active: z.boolean(),
        }),
      )
      .min(1, "A product needs at least one variant. Use one called Standard if it has no options.")
      .max(30, "Thirty variants at most."),
  })
  .superRefine((value, ctx) => {
    if (value.compareAt !== null && value.compareAt <= value.price) {
      ctx.addIssue({ code: "custom", path: ["compareAt"], message: "Compare-at price must be higher than the price, or left empty." });
    }
    const names = value.variants.map((v) => v.name.toLowerCase());
    if (new Set(names).size !== names.length) ctx.addIssue({ code: "custom", path: ["variants"], message: "Two variants have the same name." });
  });

export type ProductInput = z.input<typeof productSchema>;

/**
 * Creates or updates a product with its variants in one transaction. Returns the product id.
 *
 * SPEC-07 6.3: while the link to inventory is on, the stock of a linked variant
 * belongs to inventory and is not changed from this form, whatever the form
 * sends. Changing a linked variant's SKU unlinks it (the next refresh decides again).
 */
export async function saveProduct(db: Db, raw: unknown, now: Date = new Date(), rt: SuiteRuntime = shopRuntime()): Promise<number> {
  const input = productSchema.parse(raw);
  const linkOn = stockLinkOn(rt);
  return writeTx(db, async (t) => {
    const clash = await t.get<{ id: number }>("select id from products where slug = $1 and id <> $2", [input.slug, input.id ?? 0]);
    if (clash) throw new RuleError(`Another product already uses the slug "${input.slug}". Choose a different one.`);

    let id = input.id;
    const columns = [input.slug, input.name, input.category, input.description, input.details, input.howToUse, input.price, input.compareAt, JSON.stringify(input.images), input.featured, input.active];
    if (id === null) {
      const top = await t.get<{ top: number }>("select coalesce(max(sort_order), 0)::int as top from products");
      const row = await t.get<{ id: number }>(
        `insert into products (slug, name, category, description, details, how_to_use, price, compare_at, images, featured, active, sort_order, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, ($9::text)::jsonb, $10, $11, $12, $13) returning id`,
        [...columns, (top?.top ?? 0) + 1, now.toISOString()],
      );
      id = row!.id;
    } else {
      const updated = await t.run(
        `update products set slug = $1, name = $2, category = $3, description = $4, details = $5, how_to_use = $6, price = $7,
                compare_at = $8, images = ($9::text)::jsonb, featured = $10, active = $11 where id = $12`,
        [...columns, id],
      );
      if (updated.rowCount === 0) throw new RuleError("That product no longer exists.");
    }

    const existing = await t.all<{ id: number; sku: string; linked: boolean }>("select id, sku, linked from variants where product_id = $1", [id]);
    const existingIds = new Set(existing.map((v) => v.id));
    const before = new Map(existing.map((v) => [v.id, v]));
    const kept = new Set<number>();
    for (const v of input.variants) {
      if (v.id !== null) {
        if (!existingIds.has(v.id)) throw new RuleError("One of the variants belongs to another product. Reload the page and try again.");
        kept.add(v.id);
        const was = before.get(v.id)!;
        if (was.linked && was.sku !== v.sku) {
          await t.run("update variants set linked = false, stock_url = null where id = $1", [v.id]);
        } else if (was.linked && linkOn) {
          // Linked: inventory owns this number. Save everything except the stock.
          await t.run("update variants set name = $1, active = $2 where id = $3", [v.name, v.active, v.id]);
          continue;
        }
        if (typeof v.stockWas === "number") {
          // Apply the change the editor made, not the number they saw: an order
          // placed while the form was open must not be undone by saving it.
          await t.run("update variants set name = $1, sku = $2, stock = greatest(stock + $3::int, 0), active = $4 where id = $5", [v.name, v.sku, v.stock - v.stockWas, v.active, v.id]);
        } else {
          await t.run("update variants set name = $1, sku = $2, stock = $3, active = $4 where id = $5", [v.name, v.sku, v.stock, v.active, v.id]);
        }
      } else {
        await t.run("insert into variants (product_id, name, sku, stock, active) values ($1, $2, $3, $4, $5)", [id, v.name, v.sku, v.stock, v.active]);
      }
    }
    // A removed variant is deleted only if no order mentions it; otherwise it is switched off.
    for (const old of existing) {
      if (kept.has(old.id)) continue;
      const used = await t.get("select 1 as used from order_items where variant_id = $1 limit 1", [old.id]);
      if (used) await t.run("update variants set active = false where id = $1", [old.id]);
      else await t.run("delete from variants where id = $1", [old.id]);
    }

    const hero = await t.get<{ value: string }>("select value from settings where key = 'hero_product_id'");
    if (input.hero) await setSetting(t, "hero_product_id", String(id));
    else if (hero?.value === String(id)) await t.run("delete from settings where key = 'hero_product_id'");
    return id;
  });
}

/**
 * "Delete" from the admin. A product that appears in an order is never
 * removed: it is switched off instead. One that was never ordered is deleted.
 */
export async function removeProduct(db: Db, id: number): Promise<"hidden" | "deleted"> {
  return writeTx(db, async (t) => {
    const product = await t.get("select 1 as found from products where id = $1", [id]);
    if (!product) throw new RuleError("That product no longer exists.");
    const used = await t.get("select 1 as used from order_items where product_id = $1 limit 1", [id]);
    if (used) {
      await t.run("update products set active = false where id = $1", [id]);
      return "hidden";
    }
    await t.run("delete from variants where product_id = $1", [id]);
    await t.run("delete from products where id = $1", [id]);
    await t.run("delete from settings where key = 'hero_product_id' and value = $1", [String(id)]);
    return "deleted";
  });
}

export type AdminProductRow = {
  id: number; slug: string; name: string; category: string; price: number; compare_at: number | null;
  featured: boolean; active: boolean; image: string | null; variant_count: number; stock: number;
};

export async function listAdminProducts(db: Db): Promise<AdminProductRow[]> {
  const rows = await db.all<Omit<AdminProductRow, "image"> & { images: unknown }>(
    `select p.id, p.slug, p.name, p.category, p.price, p.compare_at, p.featured, p.active, p.images,
            (select count(*) from variants v where v.product_id = p.id)::int as variant_count,
            coalesce((select sum(v.stock) from variants v where v.product_id = p.id and v.active), 0)::int as stock
       from products p order by p.active desc, p.sort_order, p.name`,
  );
  return rows.map(({ images, ...row }) => ({ ...row, image: imageList(images)[0] ?? null }));
}

export type AdminProduct = {
  id: number; slug: string; name: string; category: string; description: string; details: string; howToUse: string;
  price: number; compareAt: number | null; images: string[]; featured: boolean; active: boolean; hero: boolean; ordered: boolean;
  /** `linked`: its stock is kept by inventory (read-only here); `stockUrl`: that item's page in inventory, when known. */
  variants: { id: number; name: string; sku: string; stock: number; active: boolean; linked: boolean; stockUrl: string | null }[];
};

export async function getAdminProduct(db: Db, id: number, rt: SuiteRuntime = shopRuntime()): Promise<AdminProduct | null> {
  const row = await db.get<{
    id: number; slug: string; name: string; category: string; description: string; details: string; how_to_use: string;
    price: number; compare_at: number | null; images: unknown; featured: boolean; active: boolean;
  }>("select id, slug, name, category, description, details, how_to_use, price, compare_at, images, featured, active from products where id = $1", [id]);
  if (!row) return null;
  // With the link to inventory off, no variant is treated as linked.
  const linkOn = stockLinkOn(rt);
  const rows = await db.all<{ id: number; name: string; sku: string; stock: number; active: boolean; linked: boolean; stock_url: string | null }>(
    "select id, name, sku, stock, active, linked, stock_url from variants where product_id = $1 order by id",
    [id],
  );
  const variants = rows.map(({ stock_url, linked, ...v }) => ({ ...v, linked: linkOn && linked, stockUrl: linkOn && linked ? stock_url : null }));
  const hero = await db.get<{ value: string }>("select value from settings where key = 'hero_product_id'");
  const ordered = await db.get("select 1 as used from order_items where product_id = $1 limit 1", [id]);
  return {
    id: row.id, slug: row.slug, name: row.name, category: row.category, description: row.description, details: row.details, howToUse: row.how_to_use,
    price: row.price, compareAt: row.compare_at, images: imageList(row.images), featured: row.featured, active: row.active,
    hero: hero?.value === String(id), ordered: !!ordered, variants,
  };
}

export async function listCategoryNames(db: Db): Promise<string[]> {
  return (await db.all<{ category: string }>("select distinct category from products order by category")).map((r) => r.category);
}
