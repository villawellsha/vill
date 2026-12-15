// Items: reading (with costs hidden from staff) and the owner's create/edit.
// Quantity and average cost are never written here: an opening balance goes
// through the stock engine as a receipt.
import { requireOwner, RuleError, transaction, type Db } from "./db-core";
import { itemMovements, type MovementView } from "./movements";
import { valueCentavos } from "./qty";
import { postReceipt, stockStatus, type PostOptions, type StockStatus } from "./stock";
import type { Actor, Kind, Role } from "./types";

export type ItemView = {
  id: number;
  sku: string;
  name: string;
  categoryId: number;
  category: string;
  unitId: number;
  unit: string;
  kind: Kind;
  qty: number;
  minOnHand: number;
  /** Null for staff. */
  avgCost: number | null;
  /** Null for staff. */
  valueCentavos: number | null;
  storageNote: string | null;
  active: boolean;
  status: StockStatus;
  createdAt: string;
  /** Flagged "Sold in the shop" (SPEC-07 6.3). */
  soldInShop: boolean;
};

type Row = {
  id: number; sku: string; name: string; category_id: number; category: string; unit_id: number; unit: string; kind: Kind;
  qty: number; avg_cost: number; min_on_hand: number; storage_note: string | null; active: boolean; created_at: string; sold_in_shop: boolean;
};

const SELECT = `
  select i.id, i.sku, i.name, i.category_id, c.name as category, i.unit_id, u.name as unit, i.kind, i.qty, i.avg_cost,
         i.min_on_hand, i.storage_note, i.active, i.created_at, i.sold_in_shop
    from items i join categories c on c.id = i.category_id join units u on u.id = i.unit_id`;

function toView(row: Row, viewer: Role): ItemView {
  const owner = viewer === "owner";
  return {
    id: row.id, sku: row.sku, name: row.name, categoryId: row.category_id, category: row.category, unitId: row.unit_id, unit: row.unit,
    kind: row.kind, qty: row.qty, minOnHand: row.min_on_hand,
    avgCost: owner ? row.avg_cost : null,
    valueCentavos: owner ? valueCentavos(row.qty, row.avg_cost) : null,
    storageNote: row.storage_note, active: row.active, status: stockStatus(row), createdAt: row.created_at,
    soldInShop: Boolean(row.sold_in_shop),
  };
}

export const ITEM_SORTS = ["sku", "name", "category", "kind", "qty", "min", "cost", "value"] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];
export type ItemFilters = { q?: string; categoryId?: number; kind?: string; status?: string; sort?: string; dir?: string };

export async function listItems(db: Db, viewer: Role, filters: ItemFilters): Promise<ItemView[]> {
  const rows = (await db.all<Row>(`${SELECT} order by i.sku`)).map((r) => toView(r, viewer));
  const q = (filters.q ?? "").trim().toLowerCase();
  const filtered = rows.filter((item) => {
    if (q && !item.sku.toLowerCase().includes(q) && !item.name.toLowerCase().includes(q)) return false;
    if (filters.categoryId && item.categoryId !== filters.categoryId) return false;
    if ((filters.kind === "consumable" || filters.kind === "reusable") && item.kind !== filters.kind) return false;
    if (filters.status === "low") return item.status === "low" || item.status === "out";
    if (filters.status === "out") return item.status === "out";
    if (filters.status === "inactive") return item.status === "inactive";
    return true;
  });
  let sort = (ITEM_SORTS as readonly string[]).includes(filters.sort ?? "") ? (filters.sort as ItemSort) : "sku";
  // Staff cannot order by figures they are not shown.
  if (viewer !== "owner" && (sort === "cost" || sort === "value")) sort = "sku";
  const sign = filters.dir === "desc" ? -1 : 1;
  const key = (item: ItemView): string | number =>
    sort === "sku" ? item.sku : sort === "name" ? item.name : sort === "category" ? item.category : sort === "kind" ? item.kind
      : sort === "qty" ? item.qty : sort === "min" ? item.minOnHand : sort === "cost" ? item.avgCost ?? 0 : item.valueCentavos ?? 0;
  return filtered.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    const order = typeof ka === "number" && typeof kb === "number" ? ka - kb : String(ka).localeCompare(String(kb), "en", { sensitivity: "base" });
    return (order || a.sku.localeCompare(b.sku)) * sign;
  });
}

export async function getItem(db: Db, viewer: Role, id: number): Promise<ItemView | null> {
  const row = await db.get<Row>(`${SELECT} where i.id = $1`, [id]);
  return row ? toView(row, viewer) : null;
}

export function itemHistory(db: Db, viewer: Role, id: number): Promise<MovementView[]> {
  return itemMovements(db, viewer, id);
}

/** What the type-to-search pickers need. No cost, for anyone. */
export type PickerItem = { id: number; sku: string; name: string; unit: string; kind: Kind; qty: number };

export async function pickerItems(db: Db, only?: Kind): Promise<PickerItem[]> {
  return db.all<PickerItem>(
    `select i.id, i.sku, i.name, u.name as unit, i.kind, i.qty from items i join units u on u.id = i.unit_id
      where i.active and ($1::text is null or i.kind = $1::text) order by i.name`,
    [only ?? null],
  );
}

export async function hasUseMovement(db: Db, itemId: number): Promise<boolean> {
  return Boolean(await db.get("select 1 as x from movements where item_id = $1 and type = 'use' limit 1", [itemId]));
}

export type ItemInput = {
  sku: string; name: string; categoryId: number; unitId: number; kind: Kind; minOnHand: number; storageNote: string | null;
  /** "Sold in the shop" (SPEC-07 6.3). Left out = unchanged on an edit, off on a new item. */
  soldInShop?: boolean;
};

/**
 * The shop sells whole units only, so the flag is refused on an item whose
 * unit allows decimals, on a reusable item, and while a fraction is on hand.
 */
async function checkSoldInShop(t: Db, input: { name: string; unitId: number; kind: Kind }, qty: number): Promise<void> {
  if (input.kind !== "consumable") throw new RuleError("Only a consumable item can be sold in the shop.");
  const unit = await t.get<{ name: string; whole_only: boolean }>("select name, whole_only from units where id = $1", [input.unitId]);
  if (!unit?.whole_only) {
    throw new RuleError(
      `${input.name} cannot be sold in the shop: its unit (${unit?.name ?? "?"}) allows decimals, and the shop sells whole numbers only. ` +
        "Choose a unit marked “whole numbers only” in Settings.",
    );
  }
  if (qty % 1000 !== 0) throw new RuleError(`${input.name} cannot be sold in the shop while a fraction is on hand. Adjust it to a whole number first.`);
}

async function checkItemInput(t: Db, input: ItemInput, selfId: number | null): Promise<{ sku: string; name: string }> {
  const sku = input.sku.trim().toUpperCase();
  const name = input.name.trim();
  if (!/^[A-Z0-9][A-Z0-9._/-]{0,29}$/.test(sku)) throw new RuleError("SKU: use letters, digits and dashes, for example AMN-0007 (30 characters at most).");
  if (!name || name.length > 80) throw new RuleError("Name is required (80 characters at most).");
  if (input.kind !== "consumable" && input.kind !== "reusable") throw new RuleError("Choose a kind: consumable or reusable.");
  if (!Number.isInteger(input.minOnHand) || input.minOnHand < 0 || input.minOnHand > 1_000_000_000) throw new RuleError("Minimum on hand must be 0 or more.");
  if (!(await t.get("select id from categories where id = $1", [input.categoryId]))) throw new RuleError("Choose a category.");
  if (!(await t.get("select id from units where id = $1", [input.unitId]))) throw new RuleError("Choose a unit.");
  const clash = await t.get<{ id: number; name: string }>("select id, name from items where upper(sku) = $1", [sku]);
  if (clash && clash.id !== selfId) throw new RuleError(`SKU ${sku} is already used by ${clash.name}. Choose another SKU.`);
  return { sku, name };
}

/** Owner only. An opening quantity is posted as a receipt with the reference "OPENING". */
export async function createItem(
  db: Db, actor: Actor, input: ItemInput & { openingQty?: number | null; openingCost?: number | null }, opts: PostOptions = {},
): Promise<number> {
  requireOwner(actor);
  return transaction(db, async (t) => {
    const { sku, name } = await checkItemInput(t, input, null);
    const soldInShop = input.soldInShop === true;
    if (soldInShop) await checkSoldInShop(t, { ...input, name }, input.openingQty ?? 0);
    const at = opts.seedAt ?? new Date().toISOString();
    const row = await t.get<{ id: number }>(
      "insert into items (sku, name, category_id, unit_id, kind, min_on_hand, storage_note, created_at, sold_in_shop) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id",
      [sku, name, input.categoryId, input.unitId, input.kind, input.minOnHand, input.storageNote?.trim() || null, at, soldInShop],
    );
    if (input.openingQty) {
      await postReceipt(t, actor, { refNo: "OPENING", lines: [{ itemId: row!.id, qty: input.openingQty, unitCost: input.openingCost ?? 0 }] }, { seedAt: opts.seedAt, suite: opts.suite });
    }
    return row!.id;
  });
}

/** Owner only. Never touches quantity or average cost. */
export async function updateItem(db: Db, actor: Actor, id: number, input: ItemInput & { active: boolean }): Promise<void> {
  requireOwner(actor);
  await transaction(db, async (t) => {
    const current = await t.get<{ kind: Kind; qty: number; sold_in_shop: boolean }>("select kind, qty, sold_in_shop from items where id = $1", [id]);
    if (!current) throw new RuleError("That item no longer exists.");
    const { sku, name } = await checkItemInput(t, input, id);
    if (current.kind !== input.kind && (await hasUseMovement(t, id))) {
      throw new RuleError("The kind cannot be changed: this item already has use movements in the ledger.");
    }
    const soldInShop = input.soldInShop ?? current.sold_in_shop;
    if (soldInShop) await checkSoldInShop(t, { ...input, name }, current.qty);
    await t.run(
      "update items set sku = $1, name = $2, category_id = $3, unit_id = $4, kind = $5, min_on_hand = $6, storage_note = $7, active = $8, sold_in_shop = $10 where id = $9",
      [sku, name, input.categoryId, input.unitId, input.kind, input.minOnHand, input.storageNote?.trim() || null, input.active, id, soldInShop],
    );
  });
}
