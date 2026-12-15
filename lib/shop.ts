// The shop link (SPEC-07 6.3). The shop stays the gatekeeper for selling; the
// two stock numbers are kept in step by sending changes, never totals:
//   order.placed    -> a use per linked line (purpose "Shop sale")
//   order.cancelled -> an adjustment back ("shop order cancelled")
// A sale inventory cannot cover is accepted and recorded as a shortfall, and
// the reconciliation page lists what still differs with two buttons.
// Every stock change goes through lib/stock.ts.
import { requireOwner, RuleError, transaction, type Db } from "./db-core";
import {
  postShopAdjustment, postShopSale, sendShopDifference, SHOP_ACTOR, SHOP_CANCEL_REASON, SHOP_RECONCILE_REASON, SHOP_SALE_PURPOSE, type PostOptions,
} from "./stock";
import { suiteFetch } from "./suite/fetch";
import { SuiteReject, type SuiteRuntime } from "./suite/types";
import type { Actor } from "./types";

const LINKED = "i.active and i.kind = 'consumable' and i.sold_in_shop";

export type SellableItem = { sku: string; name: string; unit: string; quantity: number; url: string };

/** GET /api/suite/items?sellable=1: exactly the contract's fields. No cost ever goes to the shop. */
export async function sellableItems(db: Db, baseUrl: string): Promise<SellableItem[]> {
  const rows = await db.all<{ id: number; sku: string; name: string; unit: string; qty: number }>(
    `select i.id, i.sku, i.name, u.name as unit, i.qty from items i join units u on u.id = i.unit_id where ${LINKED} order by i.sku`,
  );
  return rows.map((r) => ({ sku: r.sku, name: r.name, unit: r.unit, quantity: Math.floor(r.qty / 1000), url: `${baseUrl}/items/${r.id}` }));
}

// ── Order events ────────────────────────────────────────────────────────────

type OrderLine = { sku: string; quantity: number };
type Order = { code: string; lines: OrderLine[] };

/** Only `code` and `lines[{sku, quantity}]` are read; a payload that cannot be understood is rejected (422). */
function readOrder(payload: unknown): Order {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const code = typeof p.code === "string" ? p.code.trim() : "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(code)) throw new SuiteReject("The order event has no usable order code.");
  if (!Array.isArray(p.lines) || p.lines.length > 200) throw new SuiteReject(`Order ${code}: the lines are missing.`);
  const merged = new Map<string, number>();
  for (const raw of p.lines as unknown[]) {
    const line = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const sku = typeof line.sku === "string" ? line.sku.trim().toUpperCase() : "";
    const quantity = line.quantity;
    if (!sku || sku.length > 60 || typeof quantity !== "number" || !Number.isInteger(quantity) || quantity <= 0 || quantity > 1_000_000) {
      throw new SuiteReject(`Order ${code}: every line needs a SKU and a whole quantity above zero.`);
    }
    merged.set(sku, (merged.get(sku) ?? 0) + quantity);
  }
  return { code, lines: [...merged].map(([sku, quantity]) => ({ sku, quantity })) };
}

type Found = { id: number; qty: number; linked: boolean };

async function findItem(t: Db, sku: string): Promise<Found | undefined> {
  return t.get<Found>(`select i.id, i.qty, (${LINKED}) as linked from items i where upper(i.sku) = $1`, [sku]);
}

async function recordShortfall(t: Db, order: string, sku: string, itemId: number | null, quantity: number, reason: string, at: string): Promise<void> {
  await t.run("insert into shop_shortfalls (order_code, sku, item_id, quantity, reason, created_at) values ($1, $2, $3, $4, $5, $6)", [order, sku, itemId, quantity, reason, at]);
}

/**
 * A sale that has already happened is never refused: what inventory has is
 * used, and the rest (or a line whose SKU is not sold from inventory) is
 * recorded as a shortfall for the reconciliation page.
 */
export async function applyOrderPlaced(db: Db, payload: unknown, opts: PostOptions = {}): Promise<{ used: number; shortfalls: number }> {
  const order = readOrder(payload);
  return transaction(db, async (t) => {
    const at = opts.seedAt ?? new Date().toISOString();
    const take: { itemId: number; qty: number }[] = [];
    let shortfalls = 0;
    for (const line of order.lines) {
      const item = await findItem(t, line.sku);
      if (!item || !item.linked) {
        await recordShortfall(t, order.code, line.sku, item?.id ?? null, line.quantity, item ? "This item is not marked “Sold in the shop”." : "No inventory item has this SKU.", at);
        shortfalls += 1;
        continue;
      }
      const available = Math.floor(item.qty / 1000);
      const units = Math.min(line.quantity, available);
      if (units > 0) take.push({ itemId: item.id, qty: units * 1000 });
      if (units < line.quantity) {
        await recordShortfall(t, order.code, line.sku, item.id, line.quantity - units, `Only ${available} on hand when ${line.quantity} were sold.`, at);
        shortfalls += 1;
      }
    }
    if (take.length > 0) await postShopSale(t, order.code, take, opts);
    return { used: take.length, shortfalls };
  });
}

/**
 * Gives back what inventory actually took for the order (never more), as one
 * adjustment per line, and settles the order's open shortfalls: the shop has
 * put its own number back, so nothing is missing any more.
 */
export async function applyOrderCancelled(db: Db, payload: unknown, opts: PostOptions = {}): Promise<{ returned: number }> {
  const order = readOrder(payload);
  return transaction(db, async (t) => {
    const at = opts.seedAt ?? new Date().toISOString();
    const back: { itemId: number; qtyDelta: number }[] = [];
    for (const line of order.lines) {
      const item = await findItem(t, line.sku);
      if (item) {
        const taken = await t.get<{ used: number; returned: number }>(
          `select coalesce(-sum(qty_delta) filter (where type = 'use' and purpose = $3), 0)::int as used,
                  coalesce(sum(qty_delta) filter (where type = 'adjust' and reason = $4), 0)::int as returned
             from movements where item_id = $1 and ref_no = $2`,
          [item.id, order.code, SHOP_SALE_PURPOSE, SHOP_CANCEL_REASON],
        );
        const qty = Math.min(line.quantity * 1000, (taken?.used ?? 0) - (taken?.returned ?? 0));
        if (qty > 0) back.push({ itemId: item.id, qtyDelta: qty });
      }
      await t.run(
        "update shop_shortfalls set resolved_at = $1, resolved_by = $2, resolution = 'order cancelled' where order_code = $3 and upper(sku) = $4 and resolved_at is null",
        [at, SHOP_ACTOR.name, order.code, line.sku],
      );
    }
    if (back.length > 0) await postShopAdjustment(t, SHOP_ACTOR, { reason: SHOP_CANCEL_REASON, refNo: order.code, lines: back }, opts);
    return { returned: back.length };
  });
}

// ── Reconciliation ──────────────────────────────────────────────────────────

/** One row of the shop's GET /api/suite/variants?linked=1. */
export type ShopVariant = { sku: string; stock: number; pending_events: number };

export function isVariantList(json: unknown): json is { variants: ShopVariant[] } {
  const list = (json as { variants?: unknown } | null)?.variants;
  return Array.isArray(list) && list.every((v) => v && typeof v.sku === "string" && Number.isInteger(v.stock) && (v.pending_events === undefined || Number.isInteger(v.pending_events)));
}

export type Shortfall = { id: number; orderCode: string; sku: string; itemId: number | null; name: string | null; quantity: number; reason: string; createdAt: string };
export type Difference = { itemId: number; sku: string; name: string; unit: string; inventory: number; shop: number; difference: number; shortfall: number };

export async function openShortfalls(db: Db): Promise<Shortfall[]> {
  return db.all<Shortfall>(
    `select s.id, s.order_code as "orderCode", s.sku, s.item_id as "itemId", i.name, s.quantity, s.reason, s.created_at as "createdAt"
       from shop_shortfalls s left join items i on i.id = s.item_id where s.resolved_at is null order by s.id`,
  );
}

/** SKUs with a stock.changed event of ours that the shop has not received yet. */
async function pendingSkus(db: Db): Promise<Set<string>> {
  const rows = await db.all<{ payload: string }>("select payload from suite_outbox where target = 'shop' and type = 'stock.changed' and status = 'pending'");
  const skus = new Set<string>();
  for (const row of rows) {
    try {
      const sku = (JSON.parse(row.payload) as { sku?: unknown }).sku;
      if (typeof sku === "string") skus.add(sku.toUpperCase());
    } catch {
      // An unreadable row holds nothing back.
    }
  }
  return skus;
}

/**
 * Every linked item whose quantity differs from the shop variant's stock once
 * no events are pending in either direction (`differences`); those still
 * waiting for an event to arrive (`waiting`); and the open shortfalls.
 * `variants` is the shop's answer, or null when there is none.
 */
export async function reconciliationView(db: Db, variants: ShopVariant[] | null) {
  const shortfalls = await openShortfalls(db);
  const items = await db.all<{ id: number; sku: string; name: string; unit: string; qty: number }>(
    `select i.id, i.sku, i.name, u.name as unit, i.qty from items i join units u on u.id = i.unit_id where ${LINKED} order by i.sku`,
  );
  const differences: Difference[] = [];
  const waiting: Difference[] = [];
  const notInShop: { itemId: number; sku: string; name: string }[] = [];
  if (variants) {
    const pending = await pendingSkus(db);
    const bySku = new Map(variants.map((v) => [v.sku.toUpperCase(), v]));
    for (const item of items) {
      const variant = bySku.get(item.sku.toUpperCase());
      if (!variant) {
        notInShop.push({ itemId: item.id, sku: item.sku, name: item.name });
        continue;
      }
      const inventory = Math.floor(item.qty / 1000);
      const row: Difference = {
        itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, inventory, shop: variant.stock, difference: inventory - variant.stock,
        shortfall: shortfalls.filter((s) => s.itemId === item.id).reduce((sum, s) => sum + s.quantity, 0),
      };
      if (pending.has(item.sku.toUpperCase()) || (variant.pending_events ?? 0) > 0) waiting.push(row);
      else if (row.difference !== 0) differences.push(row);
    }
  }
  return { differences, waiting, shortfalls, notInShop, linkedItems: items.length };
}

async function settleShortfalls(t: Db, itemId: number, actor: Actor, resolution: string): Promise<void> {
  await t.run("update shop_shortfalls set resolved_at = $1, resolved_by = $2, resolution = $3 where item_id = $4 and resolved_at is null", [
    new Date().toISOString(), actor.name, resolution, itemId,
  ]);
}

/**
 * The two buttons. "inventory": the shop is sent the difference and inventory
 * does not move. "shop": inventory is adjusted to the shop's number with the
 * reason "shop reconciliation" and nothing is sent. The shop is asked for its
 * number at this moment (never from a remembered copy), outside any transaction.
 */
export async function reconcile(db: Db, rt: SuiteRuntime, actor: Actor, itemId: number, side: "inventory" | "shop", opts: PostOptions = {}): Promise<{ message: string }> {
  requireOwner(actor);
  if (!rt.config.urls.shop) throw new RuleError("The shop link is switched off (SUITE_URL_SHOP is not set), so there is nothing to reconcile with.");
  const answer = await suiteFetch(rt, "shop", "/api/suite/variants?linked=1");
  if (!answer.ok || !isVariantList(answer.json)) throw new RuleError("The shop did not answer just now, so nothing was changed. Try again in a moment.");
  const variants = answer.json.variants;
  return transaction(db, async (t) => {
    const item = await t.get<{ id: number; sku: string; name: string; qty: number; linked: boolean }>(
      `select i.id, i.sku, i.name, i.qty, (${LINKED}) as linked from items i where i.id = $1`, [itemId]);
    if (!item || !item.linked) throw new RuleError("That item is not sold in the shop.");
    const variant = variants.find((v) => v.sku.toUpperCase() === item.sku.toUpperCase());
    if (!variant) throw new RuleError(`The shop has no product with the SKU ${item.sku}.`);
    if ((await pendingSkus(t)).has(item.sku.toUpperCase()) || (variant.pending_events ?? 0) > 0) {
      throw new RuleError(`${item.name} is still waiting for a pending change to arrive. Reconcile it once nothing is pending.`);
    }
    const inventory = Math.floor(item.qty / 1000);
    const difference = inventory - variant.stock;
    if (difference === 0) {
      await settleShortfalls(t, item.id, actor, "already level");
      return { message: `${item.name} is already level at ${inventory}.` };
    }
    if (side === "inventory") {
      const queued = await sendShopDifference(t, item.id, difference, { suite: opts.suite ?? rt });
      if (!queued) throw new RuleError("The shop link is switched off, so the difference could not be sent.");
      await settleShortfalls(t, item.id, actor, "inventory is right");
      return { message: `The shop is being told to change ${item.name} by ${difference > 0 ? "+" : "−"}${Math.abs(difference)}, to ${inventory}.` };
    }
    const result = await postShopAdjustment(t, actor, { reason: SHOP_RECONCILE_REASON, lines: [{ itemId: item.id, qtyDelta: -difference * 1000 }] }, opts);
    await settleShortfalls(t, item.id, actor, "shop is right");
    return { message: `Posted as ${result.docNo}. ${item.name} is now ${variant.stock} here, the same as the shop.` };
  });
}

/** For a shortfall with no item to level (an unknown SKU): the owner marks it as dealt with. */
export async function dismissShortfall(db: Db, actor: Actor, id: number): Promise<void> {
  requireOwner(actor);
  await transaction(db, (t) =>
    t.run("update shop_shortfalls set resolved_at = $1, resolved_by = $2, resolution = 'dismissed' where id = $3 and resolved_at is null", [new Date().toISOString(), actor.name, id]),
  );
}
