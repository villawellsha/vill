import { createSchema, emptySchema, type Db } from "@/lib/db-core";
import { addDays, manilaToIso } from "@/lib/dates";
import { openPglite } from "@/lib/db-pglite";
import type { Actor, Kind } from "@/lib/types";

export const OWNER: Actor = { role: "owner", name: "Olive" };
export const STAFF: Actor = { role: "staff", name: "Sam" };
export const TODAY = "2026-12-14";

/** A UTC timestamp `daysAgo` days before TODAY at a Manila wall-clock time. */
export const at = (daysAgo: number, time = "10:00:00") => manilaToIso(addDays(TODAY, -daysAgo), time);

export type ItemRow = { id: number; qty: number; avg_cost: number; min_on_hand: number; active: boolean; kind: Kind };
export type MoveRow = {
  id: number; item_id: number; type: string; qty_delta: number; unit_cost: number | null; doc_no: string; ref_no: string | null;
  supplier_id: number | null; purpose: string | null; purpose_text: string | null; reason: string | null; note: string | null;
  actor: string; actor_name: string; created_at: string;
};

// One in-memory Postgres per test file; each test starts from an empty schema.
let shared: Promise<Db> | undefined;

export async function emptyDb(): Promise<Db> {
  const db = await (shared ??= openPglite());
  await emptySchema(db);
  await createSchema(db);
  return db;
}

const insert = async (db: Db, sql: string, params: unknown[] = []) => (await db.get<{ id: number }>(`${sql} returning id`, params))!.id;

export async function fixture() {
  const db = await emptyDb();
  const amenities = await insert(db, "insert into categories (name) values ('Guest Amenities')");
  const linens = await insert(db, "insert into categories (name) values ('Linens')");
  const pc = await insert(db, "insert into units (name) values ('pc')");
  const kg = await insert(db, "insert into units (name) values ('kg')");
  const supplierA = await insert(db, "insert into suppliers (name) values ('Sample Supplier A')");
  const supplierB = await insert(db, "insert into suppliers (name) values ('Sample Supplier B')");
  let n = 0;
  const addItem = (over: Partial<{ sku: string; name: string; kind: Kind; unit: number; category: number; min: number; active: boolean }> = {}) => {
    n += 1;
    const o = { sku: `T-${String(n).padStart(4, "0")}`, name: `Item ${n}`, kind: "consumable" as Kind, unit: pc, category: amenities, min: 0, active: true, ...over };
    return insert(
      db,
      "insert into items (sku, name, category_id, unit_id, kind, min_on_hand, active, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [o.sku, o.name, o.category, o.unit, o.kind, o.min, o.active, at(100)],
    );
  };
  const item = async (id: number) => (await db.get<ItemRow>("select * from items where id = $1", [id]))!;
  const moves = (itemId?: number) =>
    itemId === undefined ? db.all<MoveRow>("select * from movements order by id") : db.all<MoveRow>("select * from movements where item_id = $1 order by id", [itemId]);
  return { db, amenities, linens, pc, kg, supplierA, supplierB, addItem, item, moves };
}

export type Fixture = Awaited<ReturnType<typeof fixture>>;
