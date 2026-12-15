// SPEC-07 section 6.3, the shop's side of the link with inventory (`stock`).
//
// A variant is LINKED when its SKU equals the SKU of an item inventory sells
// through the shop. Inventory owns that list; the shop reads it with a signed,
// cached GET and keeps a `linked` marker (and the item's address) on the
// variant row, so nothing depends on memory and no storefront page ever asks.
//
// The two apps exchange CHANGES, never totals: the shop reports each sale and
// cancellation (lib/orders.ts), and adds what inventory reports here.
import { writeTx, type Db } from "./db-core";
import { stockLinkOn, suiteDb } from "./suite-core";
import { suiteRead } from "./suite/cache";
import type { SuiteHandlers } from "./suite/inbox";
import { SuiteReject, type SuiteRuntime } from "./suite/types";

export const STOCK_ITEMS_PATH = "/api/suite/items?sellable=1";
/** The admin asks inventory again when its last answer is older than this. */
export const LINKS_MAX_AGE_MS = 60_000;

type StockItem = { sku: string; url?: unknown };

function isItemList(json: unknown): json is { items: StockItem[] } {
  if (!json || typeof json !== "object") return false;
  const items = (json as { items?: unknown }).items;
  return Array.isArray(items) && items.every((item) => item && typeof item === "object" && typeof (item as StockItem).sku === "string");
}

const httpUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
};

export type LinkRefresh = {
  /** False when SUITE_URL_STOCK is unset: no request was made and nothing was touched. */
  on: boolean;
  /** When inventory's list was fetched (UTC ISO); null when it never answered. */
  asOf: string | null;
  /** True when inventory did not answer and the remembered list was used. */
  stale: boolean;
  /** How many variants are linked now. */
  linked: number;
};

/**
 * Brings the `linked` markers in line with inventory's list. Never throws for
 * a neighbour being down: with no answer and nothing remembered, the markers
 * stay as they are. One variant per SKU is linked (an active one first, then
 * the oldest); a variant with an empty SKU is never linked.
 */
export async function refreshLinks(db: Db, rt: SuiteRuntime, options: { maxAgeMs?: number } = {}): Promise<LinkRefresh> {
  if (!stockLinkOn(rt)) return { on: false, asOf: null, stale: false, linked: 0 };
  const read = await suiteRead<{ items: StockItem[] }>(suiteDb(db), rt, "stock", STOCK_ITEMS_PATH, { maxAgeMs: options.maxAgeMs, validate: isItemList });
  if (!read.data) {
    const kept = await db.get<{ n: number }>("select count(*)::int as n from variants where linked");
    return { on: true, asOf: null, stale: false, linked: kept?.n ?? 0 };
  }
  const urlBySku = new Map<string, string | null>();
  for (const item of read.data.items) {
    const sku = item.sku.trim();
    if (sku) urlBySku.set(sku, httpUrl(item.url));
  }
  const variants = await db.all<{ id: number; sku: string; linked: boolean; stock_url: string | null }>(
    "select id, sku, linked, stock_url from variants where linked or sku <> '' order by active desc, id",
  );
  const taken = new Set<string>();
  const changes: { id: number; linked: boolean; url: string | null }[] = [];
  let linked = 0;
  for (const v of variants) {
    const want = urlBySku.has(v.sku) && !taken.has(v.sku);
    if (want) {
      taken.add(v.sku);
      linked += 1;
    }
    const url = want ? (urlBySku.get(v.sku) ?? null) : null;
    if (v.linked !== want || v.stock_url !== url) changes.push({ id: v.id, linked: want, url });
  }
  if (changes.length > 0) {
    await writeTx(db, async (t) => {
      for (const change of changes) await t.run("update variants set linked = $1, stock_url = $2 where id = $3", [change.linked, change.url, change.id]);
    });
  }
  return { on: true, asOf: read.asOf, stale: read.stale, linked };
}

const MAX_DELTA = 1_000_000;

/**
 * Events the shop accepts (from `stock` only; the route's allow-list says so).
 * Each handler runs in the transaction that also records the event, so a
 * second delivery of the same event changes nothing.
 */
export const shopHandlers: SuiteHandlers = {
  // A receipt, adjustment, count or reconciliation on an item sold in the shop:
  // add the signed difference to that variant's stock, never below zero.
  "stock.changed": async (tx, event) => {
    const payload = (event.payload ?? {}) as { sku?: unknown; delta?: unknown };
    const sku = typeof payload.sku === "string" ? payload.sku.trim() : "";
    const delta = payload.delta;
    if (!sku || sku.length > 40) throw new SuiteReject("A stock change needs the item's SKU.");
    if (typeof delta !== "number" || !Number.isInteger(delta) || Math.abs(delta) > MAX_DELTA) throw new SuiteReject("A stock change needs a whole-number difference.");
    // Inventory only reports items it sells through the shop, so a SKU the shop
    // knows is linked by definition, even if the marker has not been refreshed yet.
    const variant = await tx.get<{ id: number }>("select id from variants where sku = $1 order by linked desc, active desc, id limit 1 for update", [sku]);
    if (!variant) throw new SuiteReject(`Unknown SKU ${sku}`);
    await tx.run("update variants set stock = greatest(0, stock + $2::int), linked = true where id = $1", [variant.id, delta]);
  },
};

export type LinkedVariant = { sku: string; stock: number; pending_events: number };

/**
 * For inventory's reconciliation page: every linked variant with the shop's
 * own stock, and how many of the shop's events about that SKU inventory has
 * not received yet (while that is above zero the two numbers may honestly differ).
 */
export async function linkedVariants(db: Db): Promise<LinkedVariant[]> {
  const variants = await db.all<{ sku: string; stock: number }>("select sku, stock from variants where linked and sku <> '' order by sku, id");
  if (variants.length === 0) return [];
  const waiting = await db.all<{ payload: string }>("select payload from suite_outbox where target = 'stock' and status = 'pending'");
  const pending = new Map<string, number>();
  for (const row of waiting) {
    try {
      const lines = (JSON.parse(row.payload) as { lines?: { sku?: unknown }[] } | null)?.lines;
      if (!Array.isArray(lines)) continue;
      for (const sku of new Set(lines.map((line) => line?.sku))) if (typeof sku === "string") pending.set(sku, (pending.get(sku) ?? 0) + 1);
    } catch {
      // Not an order event: it says nothing about a variant.
    }
  }
  return variants.map((v) => ({ sku: v.sku, stock: v.stock, pending_events: pending.get(v.sku) ?? 0 }));
}
