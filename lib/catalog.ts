// Reading the catalogue for the storefront. Server side only.
import type { Db } from "./db-core";
import type { CartLineInfo, ProductCard, VariantInfo } from "./types";

type CardRow = { id: number; slug: string; name: string; category: string; price: number; compare_at: number | null; images: unknown; stock: number };

const CARD_SELECT = `
  select p.id, p.slug, p.name, p.category, p.price, p.compare_at, p.images,
         coalesce((select sum(v.stock) from variants v where v.product_id = p.id and v.active), 0)::int as stock
    from products p`;

/** Stored images as a clean list of strings, whatever is in the column. */
export function imageList(value: unknown): string[] {
  let list: unknown = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
}

const toCard = (row: CardRow): ProductCard => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  category: row.category,
  price: row.price,
  compareAt: row.compare_at !== null && row.compare_at > row.price ? row.compare_at : null,
  image: imageList(row.images)[0] ?? null,
  soldOut: row.stock <= 0,
});

export const SORTS = { featured: "Featured", "price-asc": "Price: low to high", "price-desc": "Price: high to low" } as const;
export type Sort = keyof typeof SORTS;
export const isSort = (value: unknown): value is Sort => typeof value === "string" && Object.prototype.hasOwnProperty.call(SORTS, value);

const ORDER_BY: Record<Sort, string> = {
  featured: "p.featured desc, p.sort_order, p.name",
  "price-asc": "p.price asc, p.name",
  "price-desc": "p.price desc, p.name",
};

const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

export async function listProducts(db: Db, filter: { category?: string; q?: string; sort?: Sort } = {}): Promise<ProductCard[]> {
  const where = ["p.active"];
  const params: unknown[] = [];
  if (filter.category) {
    params.push(filter.category);
    where.push(`p.category = $${params.length}`);
  }
  if (filter.q?.trim()) {
    params.push(likePattern(filter.q.trim()));
    where.push(`p.name ilike $${params.length}`);
  }
  const rows = await db.all<CardRow>(`${CARD_SELECT} where ${where.join(" and ")} order by ${ORDER_BY[filter.sort ?? "featured"]}`, params);
  return rows.map(toCard);
}

export async function featuredProducts(db: Db, limit = 8): Promise<ProductCard[]> {
  const rows = await db.all<CardRow>(`${CARD_SELECT} where p.active and p.featured order by p.sort_order, p.name limit $1`, [limit]);
  return rows.map(toCard);
}

export type Category = { name: string; count: number; image: string | null };

/**
 * Categories that have something on sale, each with a picture borrowed from
 * one of its products: preferably one that is not already in the best-sellers row.
 */
export async function listCategories(db: Db): Promise<Category[]> {
  const rows = await db.all<{ category: string; images: unknown; featured: boolean }>(
    "select category, images, featured from products where active order by sort_order, name",
  );
  const byName = new Map<string, Category & { borrowedFromFeatured: boolean }>();
  for (const row of rows) {
    const entry = byName.get(row.category) ?? { name: row.category, count: 0, image: null, borrowedFromFeatured: false };
    entry.count += 1;
    const image = imageList(row.images)[0] ?? null;
    if (image && (entry.image === null || (entry.borrowedFromFeatured && !row.featured))) {
      entry.image = image;
      entry.borrowedFromFeatured = row.featured;
    }
    byName.set(row.category, entry);
  }
  return [...byName.values()].map(({ name, count, image }) => ({ name, count, image }));
}

export type ProductDetail = {
  id: number;
  slug: string;
  name: string;
  category: string;
  description: string;
  details: string;
  howToUse: string;
  price: number;
  compareAt: number | null;
  images: string[];
  variants: VariantInfo[];
  soldOut: boolean;
};

type ProductRow = {
  id: number; slug: string; name: string; category: string; description: string; details: string; how_to_use: string;
  price: number; compare_at: number | null; images: unknown;
};

async function detail(db: Db, row: ProductRow): Promise<ProductDetail> {
  const variants = await db.all<VariantInfo>("select id, name, sku, stock, active from variants where product_id = $1 and active order by id", [row.id]);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    details: row.details,
    howToUse: row.how_to_use,
    price: row.price,
    compareAt: row.compare_at !== null && row.compare_at > row.price ? row.compare_at : null,
    images: imageList(row.images),
    variants,
    soldOut: variants.every((v) => v.stock <= 0),
  };
}

const PRODUCT_SELECT = "select id, slug, name, category, description, details, how_to_use, price, compare_at, images from products";

/** An active product with its active variants, or null. */
export async function getProductBySlug(db: Db, slug: string): Promise<ProductDetail | null> {
  const row = await db.get<ProductRow>(`${PRODUCT_SELECT} where slug = $1 and active`, [slug]);
  return row ? detail(db, row) : null;
}

/** The product the homepage hero is built around: the chosen one, else the first featured, else the first on sale. */
export async function getHeroProduct(db: Db, heroProductId: number | null): Promise<ProductDetail | null> {
  let row = heroProductId ? await db.get<ProductRow>(`${PRODUCT_SELECT} where id = $1 and active`, [heroProductId]) : undefined;
  row ??= await db.get<ProductRow>(`${PRODUCT_SELECT} where active order by featured desc, sort_order, name limit 1`);
  return row ? detail(db, row) : null;
}

export async function relatedProducts(db: Db, product: { id: number; category: string }, limit = 3): Promise<ProductCard[]> {
  const rows = await db.all<CardRow>(
    `${CARD_SELECT} where p.active and p.category = $1 and p.id <> $2 order by p.featured desc, p.sort_order, p.name limit $3`,
    [product.category, product.id, limit],
  );
  return rows.map(toCard);
}

/** Current name, price, picture and stock for cart lines. Variants no longer on sale are left out. */
export async function cartLines(db: Db, variantIds: number[]): Promise<CartLineInfo[]> {
  const ids = [...new Set(variantIds)].filter((id) => Number.isInteger(id) && id > 0).slice(0, 100);
  if (ids.length === 0) return [];
  const rows = await db.all<{ variant_id: number; slug: string; product_name: string; variant_name: string; price: number; images: unknown; stock: number }>(
    `select v.id as variant_id, p.slug, p.name as product_name, v.name as variant_name, p.price, p.images, v.stock
       from variants v join products p on p.id = v.product_id
      where v.active and p.active and v.id in (${ids.map((_, i) => `$${i + 1}`).join(", ")})`,
    ids,
  );
  return rows.map((row) => ({
    variantId: row.variant_id,
    slug: row.slug,
    productName: row.product_name,
    variantName: row.variant_name,
    price: row.price,
    image: imageList(row.images)[0] ?? null,
    stock: row.stock,
  }));
}
