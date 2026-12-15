// The five reports. Money is whole centavos, quantities are thousandths.
// Windows are Manila calendar days ending today: "30 days" is today and the
// 29 days before it.
import { toCsv, type CsvCell } from "./csv";
import { addDays, daysBetween, formatDateTime, manilaDate, manilaToIso } from "./dates";
import { requireOwner, RuleError, type Db } from "./db-core";
import { centavosPlain, qtyPlain, valueCentavos } from "./qty";
import { SHOP_SALE } from "./constants";
import { PURPOSES } from "./stock";
import type { Actor } from "./types";

export const REPORTS = [
  { key: "shopping-list", title: "Shopping list" },
  { key: "usage-by-purpose", title: "Usage by purpose (30 days)" },
  { key: "most-used", title: "Most used (30 days)" },
  { key: "losses", title: "Losses and damage (90 days)" },
  { key: "stock-value", title: "Stock value by category" },
] as const;

export const UNUSED_DAYS = 60;
const windowStart = (today: string, days: number) => manilaToIso(addDays(today, -(days - 1)));
const share = (part: number, total: number) => (total === 0 ? 0 : (part / total) * 100);

// ── 1. Shopping list ────────────────────────────────────────────────────────

export type ShoppingRow = {
  itemId: number; sku: string; name: string; unit: string; qty: number; minOnHand: number; shortfall: number;
  /** Unit cost of the most recent receipt; the average cost when there is none. */
  lastCost: number;
  estimateCentavos: number;
};
export const NO_SUPPLIER = "No supplier on record";

export async function shoppingList(db: Db) {
  const rows = await db.all<{ id: number; sku: string; name: string; unit: string; qty: number; min_on_hand: number; avg_cost: number; last_cost: number | null; supplier: string | null }>(
    `select i.id, i.sku, i.name, u.name as unit, i.qty, i.min_on_hand, i.avg_cost, r.unit_cost as last_cost, s.name as supplier
       from items i
       join units u on u.id = i.unit_id
       left join lateral (select m.unit_cost, m.supplier_id from movements m where m.item_id = i.id and m.type = 'receive' order by m.id desc limit 1) r on true
       left join suppliers s on s.id = r.supplier_id
      where i.active and i.qty <= i.min_on_hand
      order by i.name`,
  );
  const groups = new Map<string, { supplier: string; rows: ShoppingRow[]; subtotalCentavos: number }>();
  let totalCentavos = 0;
  for (const row of rows) {
    const shortfall = row.min_on_hand - row.qty;
    const lastCost = row.last_cost ?? row.avg_cost;
    const estimateCentavos = valueCentavos(shortfall, lastCost);
    const supplier = row.supplier ?? NO_SUPPLIER;
    const group = groups.get(supplier) ?? { supplier, rows: [], subtotalCentavos: 0 };
    group.rows.push({ itemId: row.id, sku: row.sku, name: row.name, unit: row.unit, qty: row.qty, minOnHand: row.min_on_hand, shortfall, lastCost, estimateCentavos });
    group.subtotalCentavos += estimateCentavos;
    totalCentavos += estimateCentavos;
    groups.set(supplier, group);
  }
  const ordered = [...groups.values()].sort((a, b) => Number(a.supplier === NO_SUPPLIER) - Number(b.supplier === NO_SUPPLIER) || a.supplier.localeCompare(b.supplier));
  return { groups: ordered, totalCentavos, count: rows.length };
}

// ── 2. Usage by purpose ─────────────────────────────────────────────────────

export async function usageByPurpose(db: Db, today: string) {
  const uses = await db.all<{ purpose: string; qty_delta: number; unit_cost: number | null }>(
    "select purpose, qty_delta, unit_cost from movements where type = 'use' and created_at >= $1",
    [windowStart(today, 30)],
  );
  const totals = new Map<string, number>();
  let totalCentavos = 0;
  for (const use of uses) {
    const value = valueCentavos(-use.qty_delta, use.unit_cost ?? 0);
    totals.set(use.purpose, (totals.get(use.purpose) ?? 0) + value);
    totalCentavos += value;
  }
  const rows = PURPOSES.map((p) => {
    const value = totals.get(p.code) ?? 0;
    return { purpose: p.code as string, label: p.label as string, valueCentavos: value, sharePct: share(value, totalCentavos) };
  });
  // Shop sales (SPEC-07 6.3) get their own row once there are any.
  const shop = totals.get(SHOP_SALE.code) ?? 0;
  if (shop > 0) rows.push({ purpose: SHOP_SALE.code, label: SHOP_SALE.label, valueCentavos: shop, sharePct: share(shop, totalCentavos) });
  return { rows, totalCentavos };
}

// ── 3. Most used ────────────────────────────────────────────────────────────

export type MostUsedRow = { itemId: number; sku: string; name: string; unit: string; usedQty: number; valueCentavos: number; qty: number };

export async function mostUsed(db: Db, today: string): Promise<MostUsedRow[]> {
  const uses = await db.all<{ item_id: number; sku: string; name: string; unit: string; qty: number; qty_delta: number; unit_cost: number | null }>(
    `select m.item_id, i.sku, i.name, u.name as unit, i.qty, m.qty_delta, m.unit_cost
       from movements m join items i on i.id = m.item_id join units u on u.id = i.unit_id
      where m.type = 'use' and m.created_at >= $1`,
    [windowStart(today, 30)],
  );
  const byItem = new Map<number, MostUsedRow>();
  for (const use of uses) {
    const row = byItem.get(use.item_id) ?? { itemId: use.item_id, sku: use.sku, name: use.name, unit: use.unit, usedQty: 0, valueCentavos: 0, qty: use.qty };
    row.usedQty += -use.qty_delta;
    row.valueCentavos += valueCentavos(-use.qty_delta, use.unit_cost ?? 0);
    byItem.set(use.item_id, row);
  }
  return [...byItem.values()].sort((a, b) => b.usedQty - a.usedQty || a.name.localeCompare(b.name)).slice(0, 20);
}

// ── 4. Losses and damage ────────────────────────────────────────────────────

export type LossRow = { id: number; at: string; docNo: string; sku: string; name: string; unit: string; qtyDelta: number; valueCentavos: number; reason: string; actorName: string };

export async function losses(db: Db, today: string) {
  const moves = await db.all<{ id: number; created_at: string; doc_no: string; sku: string; name: string; unit: string; qty_delta: number; unit_cost: number | null; reason: string | null; actor_name: string }>(
    `select m.id, m.created_at, m.doc_no, i.sku, i.name, u.name as unit, m.qty_delta, m.unit_cost, m.reason, m.actor_name
       from movements m join items i on i.id = m.item_id join units u on u.id = i.unit_id
      where m.type = 'adjust' and m.qty_delta < 0 and m.created_at >= $1
      order by m.id desc`,
    [windowStart(today, 90)],
  );
  const rows: LossRow[] = moves.map((m) => ({
    id: m.id, at: m.created_at, docNo: m.doc_no, sku: m.sku, name: m.name, unit: m.unit, qtyDelta: m.qty_delta,
    valueCentavos: valueCentavos(-m.qty_delta, m.unit_cost ?? 0), reason: m.reason ?? "", actorName: m.actor_name,
  }));
  return { rows, totalCentavos: rows.reduce((sum, r) => sum + r.valueCentavos, 0) };
}

// ── 5. Stock value by category, and unused consumables ──────────────────────

export async function stockValueByCategory(db: Db) {
  const items = await db.all<{ category: string; qty: number; avg_cost: number; active: boolean }>(
    "select c.name as category, i.qty, i.avg_cost, i.active from categories c join items i on i.category_id = c.id order by c.name",
  );
  const byCategory = new Map<string, { category: string; items: number; valueCentavos: number }>();
  let totalCentavos = 0;
  let count = 0;
  for (const item of items) {
    // An item counts while it is active or still holds stock.
    if (!item.active && item.qty === 0) continue;
    const row = byCategory.get(item.category) ?? { category: item.category, items: 0, valueCentavos: 0 };
    const value = valueCentavos(item.qty, item.avg_cost);
    row.items += 1;
    row.valueCentavos += value;
    totalCentavos += value;
    count += 1;
    byCategory.set(item.category, row);
  }
  const rows = [...byCategory.values()].map((r) => ({ ...r, sharePct: share(r.valueCentavos, totalCentavos) }));
  return { rows, totalCentavos, items: count };
}

export type UnusedRow = { itemId: number; sku: string; name: string; unit: string; qty: number; lastDate: string; days: number; valueCentavos: number };

/** Consumables with stock and no receipt or use in the last 60 days. Adjustments are ignored. */
export async function unusedStock(db: Db, today: string): Promise<UnusedRow[]> {
  const items = await db.all<{ id: number; sku: string; name: string; unit: string; qty: number; avg_cost: number; created_at: string; last_at: string | null }>(
    `select i.id, i.sku, i.name, u.name as unit, i.qty, i.avg_cost, i.created_at,
            (select max(m.created_at) from movements m where m.item_id = i.id and m.type in ('receive', 'use')) as last_at
       from items i join units u on u.id = i.unit_id
      where i.kind = 'consumable' and i.qty > 0
      order by i.name`,
  );
  const rows: UnusedRow[] = [];
  for (const item of items) {
    const lastDate = manilaDate(item.last_at ?? item.created_at);
    const days = daysBetween(lastDate, today);
    if (days < UNUSED_DAYS) continue;
    rows.push({ itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, qty: item.qty, lastDate, days, valueCentavos: valueCentavos(item.qty, item.avg_cost) });
  }
  return rows.sort((a, b) => b.days - a.days || b.valueCentavos - a.valueCentavos);
}

// ── CSV ─────────────────────────────────────────────────────────────────────

const sku = (text: string): CsvCell => ({ excelText: text });
const money = (centavos: number): CsvCell => centavosPlain(centavos);
const pct = (value: number): CsvCell => value.toFixed(1);

/** Owner only: every report carries costs. */
export async function reportCsv(db: Db, actor: Actor, key: string, today: string): Promise<{ filename: string; csv: string }> {
  requireOwner(actor);
  let rows: CsvCell[][];
  if (key === "shopping-list") {
    const list = await shoppingList(db);
    rows = [["Supplier", "SKU", "Item", "Unit", "On hand", "Minimum on hand", "Shortfall", "Last unit cost (PHP)", "Estimated cost to restock (PHP)"]];
    for (const group of list.groups) {
      for (const r of group.rows) {
        rows.push([group.supplier, sku(r.sku), r.name, r.unit, qtyPlain(r.qty), qtyPlain(r.minOnHand), qtyPlain(r.shortfall), r.lastCost.toFixed(2), money(r.estimateCentavos)]);
      }
    }
    rows.push(["Total", "", "", "", "", "", "", "", money(list.totalCentavos)]);
  } else if (key === "usage-by-purpose") {
    const report = await usageByPurpose(db, today);
    rows = [["Purpose", "Value used (PHP)", "Share (%)"]];
    for (const r of report.rows) rows.push([r.label, money(r.valueCentavos), pct(r.sharePct)]);
    rows.push(["Total", money(report.totalCentavos), report.totalCentavos === 0 ? "0.0" : "100.0"]);
  } else if (key === "most-used") {
    rows = [["Rank", "SKU", "Item", "Unit", "Quantity used", "Value used (PHP)", "On hand now"]];
    (await mostUsed(db, today)).forEach((r, i) => rows.push([i + 1, sku(r.sku), r.name, r.unit, qtyPlain(r.usedQty), money(r.valueCentavos), qtyPlain(r.qty)]));
  } else if (key === "losses") {
    const report = await losses(db, today);
    rows = [["When (Manila)", "Document", "SKU", "Item", "Unit", "Quantity", "Value (PHP)", "Reason", "Who"]];
    for (const r of report.rows) rows.push([formatDateTime(r.at), r.docNo, sku(r.sku), r.name, r.unit, qtyPlain(r.qtyDelta), money(r.valueCentavos), r.reason, r.actorName]);
    rows.push(["Total", "", "", "", "", "", money(report.totalCentavos), "", ""]);
  } else if (key === "stock-value") {
    const report = await stockValueByCategory(db);
    rows = [["Category", "Items", "Stock value (PHP)", "Share (%)"]];
    for (const r of report.rows) rows.push([r.category, r.items, money(r.valueCentavos), pct(r.sharePct)]);
    rows.push(["Total", report.items, money(report.totalCentavos), report.totalCentavos === 0 ? "0.0" : "100.0"]);
    rows.push([]);
    rows.push(["Unused consumables (no receipt or use in 60 days)"]);
    rows.push(["SKU", "Item", "Unit", "On hand", "Last receipt or use", "Days since", "Value tied up (PHP)"]);
    for (const r of await unusedStock(db, today)) rows.push([sku(r.sku), r.name, r.unit, qtyPlain(r.qty), r.lastDate, r.days, money(r.valueCentavos)]);
  } else {
    throw new RuleError("There is no report with that name.");
  }
  return { filename: `${key}-${today}.csv`, csv: toCsv(rows) };
}
