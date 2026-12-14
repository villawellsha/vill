import { all, get, openDatabase, run, type Db } from "@/lib/db-core";
import { addDays, manilaToIso } from "@/lib/dates";
import type { Actor, Kind } from "@/lib/types";

export const OWNER: Actor = { role: "owner", name: "Olive" };
export const STAFF: Actor = { role: "staff", name: "Sam" };
export const TODAY = "2026-12-14";

/** A UTC timestamp `daysAgo` days before TODAY at a Manila wall-clock time. */
export const at = (daysAgo: number, time = "10:00:00") => manilaToIso(addDays(TODAY, -daysAgo), time);

export type ItemRow = { id: number; qty: number; avg_cost: number; min_on_hand: number; active: number; kind: Kind };
export type MoveRow = {
  id: number; item_id: number; type: string; qty_delta: number; unit_cost: number | null; doc_no: string; ref_no: string | null;
  supplier_id: number | null; purpose: string | null; purpose_text: string | null; reason: string | null; note: string | null;
  actor: string; actor_name: string; created_at: string;
};

export function fixture() {
  const db = openDatabase(":memory:");
  const amenities = run(db, "INSERT INTO categories (name) VALUES ('Guest Amenities')").id;
  const linens = run(db, "INSERT INTO categories (name) VALUES ('Linens')").id;
  const pc = run(db, "INSERT INTO units (name) VALUES ('pc')").id;
  const kg = run(db, "INSERT INTO units (name) VALUES ('kg')").id;
  const supplierA = run(db, "INSERT INTO suppliers (name, contact) VALUES ('Sample Supplier A', '')").id;
  const supplierB = run(db, "INSERT INTO suppliers (name, contact) VALUES ('Sample Supplier B', '')").id;
  let n = 0;
  const addItem = (over: Partial<{ sku: string; name: string; kind: Kind; unit: number; category: number; min: number; active: number }> = {}) => {
    n += 1;
    const o = { sku: `T-${String(n).padStart(4, "0")}`, name: `Item ${n}`, kind: "consumable" as Kind, unit: pc, category: amenities, min: 0, active: 1, ...over };
    return run(
      db,
      "INSERT INTO items (sku, name, category_id, unit_id, kind, min_on_hand, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      o.sku, o.name, o.category, o.unit, o.kind, o.min, o.active, at(100),
    ).id;
  };
  const item = (id: number) => get<ItemRow>(db, "SELECT * FROM items WHERE id = ?", id)!;
  const moves = (itemId?: number) =>
    itemId === undefined ? all<MoveRow>(db, "SELECT * FROM movements ORDER BY id") : all<MoveRow>(db, "SELECT * FROM movements WHERE item_id = ? ORDER BY id", itemId);
  return { db, amenities, linens, pc, kg, supplierA, supplierB, addItem, item, moves };
}

export type Fixture = ReturnType<typeof fixture>;
export type { Db };
