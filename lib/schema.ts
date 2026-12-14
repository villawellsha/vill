import { writeTx, type Db } from "./db-core";

// Timestamps are ISO 8601 UTC text, as the spec defines them. Money is whole pesos.
// Table names are unqualified: the connection's search_path is the app's schema.
const TABLES = [
  `create table if not exists products (
    id integer generated always as identity primary key,
    slug text not null unique,
    name text not null,
    category text not null,
    description text not null default '',
    details text not null default '',
    how_to_use text not null default '',
    price integer not null check (price >= 0),
    compare_at integer,
    images jsonb not null default '[]',
    featured boolean not null default false,
    active boolean not null default true,
    sort_order integer not null default 0,
    created_at text not null
  )`,
  `create table if not exists variants (
    id integer generated always as identity primary key,
    product_id integer not null references products(id),
    name text not null,
    sku text not null default '',
    stock integer not null default 0 check (stock >= 0),
    active boolean not null default true
  )`,
  `create table if not exists orders (
    id integer generated always as identity primary key,
    code text not null unique,
    customer_name text not null,
    mobile text not null,
    province text not null,
    city text not null,
    address text not null,
    notes text not null default '',
    region_group text not null check (region_group in ('ncr','luzon','vismin')),
    payment_method text not null check (payment_method in ('cod','gcash')),
    gcash_ref text,
    subtotal integer not null,
    shipping_fee integer not null,
    total integer not null,
    status text not null default 'new' check (status in ('new','confirmed','shipped','delivered','cancelled')),
    admin_notes text,
    restocked_at text,
    idempotency_key text not null unique,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists order_items (
    id integer generated always as identity primary key,
    order_id integer not null references orders(id),
    product_id integer not null references products(id),
    variant_id integer not null references variants(id),
    name_snapshot text not null,
    variant_snapshot text not null,
    price_snapshot integer not null,
    qty integer not null check (qty > 0)
  )`,
  `create table if not exists settings (key text primary key, value text not null)`,
  // Login lockout lives in the database: a serverless host runs several copies of the app.
  `create table if not exists login_attempts (ip text primary key, failures integer not null default 0, locked_until text)`,
  `create table if not exists app_meta (id integer primary key check (id = 1), created_at text not null)`,
  `create index if not exists idx_products_category on products(category, active)`,
  `create index if not exists idx_variants_product on variants(product_id)`,
  `create index if not exists idx_orders_status on orders(status, created_at)`,
  `create index if not exists idx_order_items_order on order_items(order_id)`,
];

/** Placeholder values; the owner changes them in /admin/settings. */
export const DEFAULT_SETTINGS: Record<string, string> = {
  free_shipping_threshold: "1500",
  gcash_number: "0917 000 0000",
  gcash_name: "Balay Lokal",
  shipping_fee_ncr: "100",
  shipping_fee_luzon: "150",
  shipping_fee_vismin: "200",
  low_stock_threshold: "5",
};

/** Creates the app's schema and tables when they are missing. Safe to run on every boot. */
export async function migrate(db: Db, schema: string): Promise<void> {
  // `schema` has been checked by schemaName(): a plain lower-case identifier.
  await db.run(`create schema if not exists ${schema}`);
  await writeTx(db, async (t) => {
    for (const statement of TABLES) await t.run(statement);
    await t.run("insert into app_meta (id, created_at) values (1, $1) on conflict (id) do nothing", [new Date().toISOString()]);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      await t.run("insert into settings (key, value) values ($1, $2) on conflict (key) do nothing", [key, value]);
    }
  });
}

/** Drops and recreates only the app's own schema. */
export async function resetSchema(db: Db, schema: string): Promise<void> {
  await db.run(`drop schema if exists ${schema} cascade`);
  await migrate(db, schema);
}
