// The stock engine. Every change to stock goes through this module: nothing
// else writes to `movements`, `items.qty` or `items.avg_cost`.
//
// Each posting runs in one transaction that takes the app's advisory lock
// first (the Postgres stand-in for BEGIN IMMEDIATE), re-reads the items,
// validates every line, then writes all lines or none.
import { manilaPeriod } from "./dates";
import { requireFullOwner, requireOwner, RuleError, transaction, type Db } from "./db-core";
import { round4, withUnit } from "./qty";
import { enqueueEvent } from "./suite/outbox";
import type { SuiteRuntime } from "./suite/types";
import { suiteRuntime } from "./suite-link";
import type { Actor, Kind } from "./types";

import { ADJUST_REASONS, COUNT_REASON, PURPOSES } from "./constants";
export { ADJUST_REASONS, COUNT_REASON, PURPOSES, purposeLabel, type PurposeCode } from "./constants";

const MAX_LINES = 200;
/** One million units: keeps every quantity far inside a 32-bit integer. */
const MAX_QTY = 1_000_000_000;

export type PostOptions = {
  /** Random key made when the form loaded: the same key never posts twice. */
  formKey?: string;
  /** Seed only: the timestamp to write. The app never passes this. */
  seedAt?: string;
  /** Tests only: the suite settings to use instead of the environment's. */
  suite?: SuiteRuntime;
};

export type PostedLine = { itemId: number; sku: string; name: string; unit: string; qtyDelta: number; newQty: number };
export type PostResult = { docNo: string; duplicate: boolean; lines: PostedLine[] };

type ItemState = { id: number; sku: string; name: string; unit: string; kind: Kind; qty: number; avg_cost: number; active: boolean; sold_in_shop: boolean };

// ── The shop link (SPEC-07 6.3) ─────────────────────────────────────────────

/** Recorded as "who" on movements the shop caused. */
export const SHOP_ACTOR: Actor = { role: "owner", name: "Shop (automatic)" };
export const SHOP_SALE_PURPOSE = "shop_sale";
export const SHOP_CANCEL_REASON = "shop order cancelled";
export const SHOP_RECONCILE_REASON = "shop reconciliation";

/** A shop variant is linked to an item that is active, consumable and flagged "Sold in the shop". */
export function isLinked(item: { active: boolean; kind: Kind; sold_in_shop: boolean }): boolean {
  return Boolean(item.active) && item.kind === "consumable" && Boolean(item.sold_in_shop);
}

/** The shop sells whole units only, so a flagged item never holds a fraction. */
function wholeForShop(item: ItemState, qty: number): void {
  if (item.sold_in_shop && qty % 1000 !== 0) {
    throw new RuleError(`${item.name} is sold in the shop, so it moves in whole numbers only (no fractions of a ${item.unit}).`);
  }
}

/**
 * Tells the shop about a change it did not cause, as a signed difference in
 * whole units (changes, never totals). The event row is written in the
 * posting's own transaction, so it exists exactly when the movement does.
 * Nothing is queued when the item is not linked or the shop link is off.
 */
async function tellShop(t: Db, item: ItemState, qtyDelta: number, reason: "receipt" | "adjustment" | "count" | "reconciliation", opts: PostOptions): Promise<boolean> {
  if (!isLinked(item) || qtyDelta === 0) return false;
  const id = await enqueueEvent(t, { target: "shop", type: "stock.changed", payload: { sku: item.sku, delta: qtyDelta / 1000, reason } }, opts.suite ?? suiteRuntime());
  return id !== null;
}

// ── The two rules that decide the numbers ───────────────────────────────────

/** Weighted average after a receipt. With nothing on hand it is simply the receipt cost. */
export function averageAfterReceipt(oldQty: number, oldAvg: number, rcvQty: number, rcvCost: number): number {
  if (oldQty <= 0) return round4(rcvCost);
  return round4((oldQty * oldAvg + rcvQty * rcvCost) / (oldQty + rcvQty));
}

export function isLow(item: { qty: number; min_on_hand: number; active: boolean }): boolean {
  return Boolean(item.active) && item.qty <= item.min_on_hand;
}

export type StockStatus = "inactive" | "out" | "low" | "ok";
export function stockStatus(item: { qty: number; min_on_hand: number; active: boolean }): StockStatus {
  if (!item.active) return "inactive";
  if (item.qty === 0) return "out";
  return item.qty <= item.min_on_hand ? "low" : "ok";
}

export async function lowStockCount(db: Db): Promise<number> {
  return (await db.get<{ n: number }>("select count(*)::int as n from items where active and qty <= min_on_hand"))!.n;
}

// ── Shared pieces of a posting ──────────────────────────────────────────────

async function loadItem(t: Db, id: number, cache?: Map<number, ItemState>): Promise<ItemState> {
  const cached = cache?.get(id);
  if (cached) return cached;
  const item = await t.get<ItemState>(
    "select i.id, i.sku, i.name, u.name as unit, i.kind, i.qty, i.avg_cost, i.active, i.sold_in_shop from items i join units u on u.id = i.unit_id where i.id = $1",
    [id],
  );
  if (!item) throw new RuleError("One of the items no longer exists. Reload the page and pick it again.");
  cache?.set(id, item);
  return item;
}

async function nextDocNo(t: Db, prefix: string, at: string): Promise<string> {
  const period = manilaPeriod(at);
  const row = await t.get<{ last_no: number }>(
    `insert into doc_counters (prefix, period, last_no) values ($1, $2, 1)
     on conflict (prefix, period) do update set last_no = doc_counters.last_no + 1 returning last_no`,
    [prefix, period],
  );
  return `${prefix}-${period}-${String(row!.last_no).padStart(4, "0")}`;
}

/** What a document posted, with each item's quantity right after it. */
async function resultForDoc(t: Db, docNo: string): Promise<PostedLine[]> {
  return t.all<PostedLine>(
    `select m.item_id as "itemId", i.sku, i.name, u.name as unit, m.qty_delta as "qtyDelta",
            (select sum(b.qty_delta)::int from movements b where b.item_id = m.item_id and b.id <= m.id) as "newQty"
       from movements m join items i on i.id = m.item_id join units u on u.id = i.unit_id
      where m.doc_no = $1 order by m.id`,
    [docNo],
  );
}

async function alreadyPosted(t: Db, formKey: string | undefined): Promise<PostResult | null> {
  if (!formKey) return null;
  const row = await t.get<{ doc_no: string }>("select doc_no from posted_keys where form_key = $1", [formKey]);
  return row ? { docNo: row.doc_no, duplicate: true, lines: await resultForDoc(t, row.doc_no) } : null;
}

async function rememberKey(t: Db, formKey: string | undefined, docNo: string, at: string): Promise<void> {
  if (formKey) await t.run("insert into posted_keys (form_key, doc_no, created_at) values ($1, $2, $3)", [formKey, docNo, at]);
}

type NewMovement = {
  itemId: number; type: "receive" | "use" | "adjust"; qtyDelta: number; unitCost: number; docNo: string; at: string; actor: Actor;
  refNo?: string | null; supplierId?: number | null; purpose?: string | null; purposeText?: string | null; reason?: string | null; note?: string | null;
  bookingCode?: string | null;
};

/** Writes one ledger row and the item's cache in the same transaction. */
async function writeMovement(t: Db, item: ItemState, m: NewMovement, newQty: number, newAvg: number): Promise<PostedLine> {
  if (newQty < 0 || newQty > 2 * MAX_QTY) throw new RuleError(`${item.name}: the resulting quantity is out of range.`);
  await t.run(
    `insert into movements (item_id, type, qty_delta, unit_cost, doc_no, ref_no, supplier_id, purpose, purpose_text, reason, note, actor, actor_name, created_at, booking_code)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [m.itemId, m.type, m.qtyDelta, m.unitCost, m.docNo, m.refNo ?? null, m.supplierId ?? null, m.purpose ?? null, m.purposeText ?? null,
      m.reason ?? null, m.note ?? null, m.actor.role, m.actor.name, m.at, m.bookingCode ?? null],
  );
  await t.run("update items set qty = $1, avg_cost = $2 where id = $3", [newQty, newAvg, item.id]);
  item.qty = newQty;
  item.avg_cost = newAvg;
  return { itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, qtyDelta: m.qtyDelta, newQty };
}

const clean = (text: string | null | undefined, max = 200): string | null => {
  const value = (text ?? "").trim().slice(0, max);
  return value === "" ? null : value;
};

function checkActor(actor: Actor): void {
  if ((actor.role !== "owner" && actor.role !== "staff") || !actor.name.trim()) throw new RuleError("Log in again: the session has no name or role.");
}

function checkLines(lines: { itemId: number; qty: number }[]): void {
  if (lines.length === 0) throw new RuleError("Add at least one item line before posting.");
  if (lines.length > MAX_LINES) throw new RuleError(`Too many lines in one posting (the limit is ${MAX_LINES}). Split it in two.`);
  for (const line of lines) {
    if (!Number.isInteger(line.itemId)) throw new RuleError("Pick an item on every line.");
    if (!Number.isInteger(line.qty) || line.qty <= 0) throw new RuleError("Every quantity must be greater than 0.");
    if (line.qty > MAX_QTY) throw new RuleError("A quantity is too large. Check the number typed.");
  }
}

// ── Receiving ───────────────────────────────────────────────────────────────

export type ReceiptInput = {
  supplierId?: number | null;
  refNo?: string | null;
  note?: string | null;
  lines: { itemId: number; qty: number; unitCost: number }[];
};

export async function postReceipt(db: Db, actor: Actor, input: ReceiptInput, opts: PostOptions = {}): Promise<PostResult> {
  checkActor(actor);
  checkLines(input.lines);
  for (const line of input.lines) {
    if (!Number.isFinite(line.unitCost) || line.unitCost < 0) throw new RuleError("Every unit cost must be 0 or more.");
    if (line.unitCost > 1e9) throw new RuleError("A unit cost is too large. Check the number typed.");
  }
  return transaction(db, async (t) => {
    const earlier = await alreadyPosted(t, opts.formKey);
    if (earlier) return earlier;
    const at = opts.seedAt ?? new Date().toISOString();
    if (input.supplierId != null && !(await t.get("select id from suppliers where id = $1", [input.supplierId]))) {
      throw new RuleError("That supplier no longer exists. Pick another one.");
    }
    const items = new Map<number, ItemState>();
    // Validate everything before writing anything.
    for (const line of input.lines) {
      const item = await loadItem(t, line.itemId, items);
      if (!item.active) throw new RuleError(`${item.name} is inactive and cannot be received. Reactivate it first.`);
      wholeForShop(item, line.qty);
    }
    const docNo = await nextDocNo(t, "RCV", at);
    const lines: PostedLine[] = [];
    // Lines apply in order, so an item on two lines is averaged twice.
    for (const line of input.lines) {
      const item = items.get(line.itemId)!;
      const cost = round4(line.unitCost);
      const newAvg = averageAfterReceipt(item.qty, item.avg_cost, line.qty, cost);
      lines.push(
        await writeMovement(
          t, item,
          { itemId: item.id, type: "receive", qtyDelta: line.qty, unitCost: cost, docNo, at, actor, refNo: clean(input.refNo, 60), supplierId: input.supplierId ?? null, note: clean(input.note) },
          item.qty + line.qty, newAvg,
        ),
      );
      await tellShop(t, item, line.qty, "receipt", opts);
    }
    await rememberKey(t, opts.formKey, docNo, at);
    return { docNo, duplicate: false, lines };
  });
}

// ── Using ───────────────────────────────────────────────────────────────────

export type UseInput = {
  purpose: string;
  purposeText?: string | null;
  refNo?: string | null;
  note?: string | null;
  lines: { itemId: number; qty: number }[];
};

export async function postUse(db: Db, actor: Actor, input: UseInput, opts: PostOptions = {}): Promise<PostResult> {
  checkActor(actor);
  if (!PURPOSES.some((p) => p.code === input.purpose)) throw new RuleError("Choose a purpose: where did these supplies go?");
  const purposeText = input.purpose === "other" ? clean(input.purposeText, 120) : null;
  if (input.purpose === "other" && !purposeText) throw new RuleError("For the purpose Other, type what the supplies were used for.");
  checkLines(input.lines);
  return transaction(db, async (t) => {
    const earlier = await alreadyPosted(t, opts.formKey);
    if (earlier) return earlier;
    const at = opts.seedAt ?? new Date().toISOString();
    const items = new Map<number, ItemState>();
    const totals = new Map<number, number>();
    for (const line of input.lines) {
      const item = await loadItem(t, line.itemId, items);
      if (item.kind === "reusable") throw new RuleError(`${item.name} is a reusable item. Record damage or loss as an adjustment.`);
      if (!item.active) throw new RuleError(`${item.name} is inactive and cannot be used. Reactivate it first.`);
      wholeForShop(item, line.qty);
      totals.set(item.id, (totals.get(item.id) ?? 0) + line.qty);
    }
    // Hard block: the total asked for an item, across all lines, against what is on hand now.
    for (const [itemId, total] of totals) {
      const item = items.get(itemId)!;
      if (total > item.qty) {
        throw new RuleError(`Cannot use ${withUnit(total, item.unit)} of ${item.name} — only ${withUnit(item.qty, item.unit)} on hand.`);
      }
    }
    // A reference that is a booking the booking system told us about is stored as that booking's code (SPEC-07 6.2).
    let refNo = clean(input.refNo, 60);
    const booking = refNo ? await t.get<{ code: string }>("select code from bookings_ref where upper(code) = upper($1)", [refNo]) : undefined;
    if (booking) refNo = booking.code;
    const docNo = await nextDocNo(t, "USE", at);
    const lines: PostedLine[] = [];
    for (const line of input.lines) {
      const item = items.get(line.itemId)!;
      lines.push(
        await writeMovement(
          t, item,
          { itemId: item.id, type: "use", qtyDelta: -line.qty, unitCost: item.avg_cost, docNo, at, actor, refNo, purpose: input.purpose, purposeText, note: clean(input.note),
            bookingCode: booking?.code ?? null },
          item.qty - line.qty, item.avg_cost,
        ),
      );
    }
    await rememberKey(t, opts.formKey, docNo, at);
    return { docNo, duplicate: false, lines };
  });
}

// ── Adjusting (owner only) ──────────────────────────────────────────────────

export type AdjustInput = { itemId: number; qtyDelta: number; reason: string; reasonText?: string | null; note?: string | null };

export async function postAdjustment(db: Db, actor: Actor, input: AdjustInput, opts: PostOptions = {}): Promise<PostResult> {
  checkActor(actor);
  requireOwner(actor);
  const reason = ADJUST_REASONS.find((r) => r.code === input.reason);
  if (!reason) throw new RuleError("Choose a reason for the adjustment.");
  const reasonText = clean(input.reasonText, 120);
  if (reason.code === "other" && !reasonText) throw new RuleError("For the reason Other, type what happened.");
  if (!Number.isInteger(input.qtyDelta) || Math.abs(input.qtyDelta) > MAX_QTY) throw new RuleError("Enter the quantity to add or remove, for example -2 or 5.");
  if (input.qtyDelta === 0) throw new RuleError("The adjustment is zero: enter the quantity to add or remove.");
  return transaction(db, async (t) => {
    const earlier = await alreadyPosted(t, opts.formKey);
    if (earlier) return earlier;
    const at = opts.seedAt ?? new Date().toISOString();
    const item = await loadItem(t, input.itemId);
    wholeForShop(item, input.qtyDelta);
    const newQty = item.qty + input.qtyDelta;
    if (newQty < 0) {
      throw new RuleError(`Cannot remove ${withUnit(-input.qtyDelta, item.unit)} of ${item.name} — only ${withUnit(item.qty, item.unit)} on hand.`);
    }
    const docNo = await nextDocNo(t, "ADJ", at);
    const line = await writeMovement(
      t, item,
      { itemId: item.id, type: "adjust", qtyDelta: input.qtyDelta, unitCost: item.avg_cost, docNo, at, actor,
        reason: reason.code === "other" ? `Other: ${reasonText}` : reason.label, note: clean(input.note) },
      newQty, item.avg_cost,
    );
    await tellShop(t, item, input.qtyDelta, "adjustment", opts);
    await rememberKey(t, opts.formKey, docNo, at);
    return { docNo, duplicate: false, lines: [line] };
  });
}

export type CostCorrectionInput = { itemId: number; newCost: number; reason: string; note?: string | null };

/** Sets a new average cost with a zero-quantity ledger entry. */
export async function postCostCorrection(db: Db, actor: Actor, input: CostCorrectionInput, opts: PostOptions = {}): Promise<PostResult> {
  checkActor(actor);
  requireFullOwner(actor);
  if (!Number.isFinite(input.newCost) || input.newCost < 0 || input.newCost > 1e9) throw new RuleError("The new average cost must be 0 or more.");
  const reason = clean(input.reason, 120);
  if (!reason) throw new RuleError("Type a reason for the cost correction.");
  return transaction(db, async (t) => {
    const earlier = await alreadyPosted(t, opts.formKey);
    if (earlier) return earlier;
    const at = opts.seedAt ?? new Date().toISOString();
    const item = await loadItem(t, input.itemId);
    const newCost = round4(input.newCost);
    const docNo = await nextDocNo(t, "ADJ", at);
    const line = await writeMovement(
      t, item,
      { itemId: item.id, type: "adjust", qtyDelta: 0, unitCost: newCost, docNo, at, actor, reason, note: clean(input.note) },
      item.qty, newCost,
    );
    await rememberKey(t, opts.formKey, docNo, at);
    return { docNo, duplicate: false, lines: [line] };
  });
}

// ── Physical count ──────────────────────────────────────────────────────────

type SessionRow = { id: number; doc_no: string; status: "open" | "posted" | "discarded"; started_at: string };

async function loadSession(t: Db, sessionId: number): Promise<SessionRow> {
  const session = await t.get<SessionRow>("select id, doc_no, status, started_at from count_sessions where id = $1", [sessionId]);
  if (!session) throw new RuleError("That count no longer exists. Go back to the count page.");
  return session;
}

function mustBeOpen(session: SessionRow): void {
  if (session.status !== "open") throw new RuleError(`Count ${session.doc_no} is already ${session.status} and can no longer be changed.`);
}

export async function startCount(
  db: Db, actor: Actor, input: { scope: "all" | "category"; categoryId?: number | null }, opts: PostOptions = {},
): Promise<{ sessionId: number; docNo: string }> {
  checkActor(actor);
  if (input.scope !== "all" && input.scope !== "category") throw new RuleError("Choose what to count: everything, or one category.");
  const categoryId = input.scope === "category" ? input.categoryId ?? null : null;
  if (input.scope === "category" && !Number.isInteger(categoryId)) throw new RuleError("Choose the category to count.");
  return transaction(db, async (t) => {
    const open = await t.get<{ doc_no: string }>("select doc_no from count_sessions where status = 'open'");
    if (open) throw new RuleError(`A count is already open (${open.doc_no}). Post or discard it before starting another.`);
    if (categoryId !== null && !(await t.get("select id from categories where id = $1", [categoryId]))) {
      throw new RuleError("That category no longer exists. Choose another.");
    }
    const at = opts.seedAt ?? new Date().toISOString();
    const docNo = await nextDocNo(t, "CNT", at);
    const session = await t.get<{ id: number }>(
      "insert into count_sessions (doc_no, scope, category_id, status, started_at, started_by) values ($1, $2, $3, 'open', $4, $5) returning id",
      [docNo, input.scope, categoryId, at, actor.name],
    );
    // Every active item in scope, plus inactive items that still hold stock.
    await t.run(
      `insert into count_lines (session_id, item_id, expected)
       select $1, id, qty from items where (active or qty > 0) and ($2::int is null or category_id = $2::int) order by id`,
      [session!.id, categoryId],
    );
    return { sessionId: session!.id, docNo };
  });
}

/** Saves one line as it is typed. `actual` null means "not counted". */
export async function saveCountLine(db: Db, sessionId: number, itemId: number, actual: number | null): Promise<{ variance: number | null }> {
  if (actual !== null && (!Number.isInteger(actual) || actual < 0 || actual > MAX_QTY)) throw new RuleError("A counted quantity must be 0 or more.");
  return transaction(db, async (t) => {
    mustBeOpen(await loadSession(t, sessionId));
    const row = await t.get<{ variance: number | null }>(
      "update count_lines set actual = $1::int, variance = $1::int - expected where session_id = $2 and item_id = $3 returning variance",
      [actual, sessionId, itemId],
    );
    if (!row) throw new RuleError("That item is not part of this count.");
    return { variance: row.variance };
  });
}

/** One adjust movement per line with a non-zero variance: exactly the variance. */
export async function postCount(db: Db, actor: Actor, sessionId: number, opts: PostOptions = {}): Promise<PostResult> {
  checkActor(actor);
  return transaction(db, async (t) => {
    const session = await loadSession(t, sessionId);
    mustBeOpen(session);
    const at = opts.seedAt ?? new Date().toISOString();
    const variances = await t.all<{ item_id: number; variance: number }>(
      "select item_id, variance from count_lines where session_id = $1 and actual is not null and variance <> 0 order by id",
      [sessionId],
    );
    const items: ItemState[] = [];
    for (const line of variances) {
      const item = await loadItem(t, line.item_id);
      if (item.qty + line.variance < 0) {
        throw new RuleError(
          `Cannot post the count: ${item.name} has a variance of ${withUnit(line.variance, item.unit, true)} but only ${withUnit(item.qty, item.unit)} on hand now. ` +
            "Stock moved after the count started. Count that item again, then post.",
        );
      }
      wholeForShop(item, line.variance);
      items.push(item);
    }
    const lines: PostedLine[] = [];
    for (const [index, line] of variances.entries()) {
      const item = items[index];
      lines.push(
        await writeMovement(
          t, item,
          { itemId: item.id, type: "adjust", qtyDelta: line.variance, unitCost: item.avg_cost, docNo: session.doc_no, at, actor, reason: COUNT_REASON },
          item.qty + line.variance, item.avg_cost,
        ),
      );
      // A count posted here is always pushed to the shop.
      await tellShop(t, item, line.variance, "count", opts);
    }
    await t.run("update count_sessions set status = 'posted', posted_at = $1, posted_by = $2 where id = $3", [at, actor.name, sessionId]);
    return { docNo: session.doc_no, duplicate: false, lines };
  });
}

export async function discardCount(db: Db, actor: Actor, sessionId: number, opts: PostOptions = {}): Promise<void> {
  checkActor(actor);
  await transaction(db, async (t) => {
    mustBeOpen(await loadSession(t, sessionId));
    await t.run("update count_sessions set status = 'discarded', posted_at = $1, posted_by = $2 where id = $3", [
      opts.seedAt ?? new Date().toISOString(), actor.name, sessionId,
    ]);
  });
}

// ── Postings the shop link makes (SPEC-07 6.3) ──────────────────────────────
// Called by lib/shop.ts from inside the transaction that records the event.
// None of them tells the shop anything: the shop already knows (no loop).

export type ShopLine = { itemId: number; qty: number };

/** One use per line at the item's average cost, purpose "Shop sale", reference the order code. */
export async function postShopSale(db: Db, orderCode: string, lines: ShopLine[], opts: PostOptions = {}): Promise<PostResult> {
  checkLines(lines);
  return transaction(db, async (t) => {
    const at = opts.seedAt ?? new Date().toISOString();
    const items = new Map<number, ItemState>();
    const totals = new Map<number, number>();
    for (const line of lines) {
      const item = await loadItem(t, line.itemId, items);
      if (!isLinked(item)) throw new RuleError(`${item.name} is not sold in the shop.`);
      wholeForShop(item, line.qty);
      totals.set(item.id, (totals.get(item.id) ?? 0) + line.qty);
    }
    for (const [itemId, total] of totals) {
      const item = items.get(itemId)!;
      if (total > item.qty) throw new RuleError(`Cannot use ${withUnit(total, item.unit)} of ${item.name} — only ${withUnit(item.qty, item.unit)} on hand.`);
    }
    const docNo = await nextDocNo(t, "USE", at);
    const posted: PostedLine[] = [];
    for (const line of lines) {
      const item = items.get(line.itemId)!;
      posted.push(
        await writeMovement(
          t, item,
          { itemId: item.id, type: "use", qtyDelta: -line.qty, unitCost: item.avg_cost, docNo, at, actor: SHOP_ACTOR, refNo: clean(orderCode, 60), purpose: SHOP_SALE_PURPOSE },
          item.qty - line.qty, item.avg_cost,
        ),
      );
    }
    return { docNo, duplicate: false, lines: posted };
  });
}

/**
 * Quantity adjustments made for the shop link, all under one document:
 * a cancelled order coming back ("shop order cancelled", by the shop) or
 * "Shop is right" on the reconciliation page ("shop reconciliation", by a person).
 */
export async function postShopAdjustment(
  db: Db, actor: Actor, input: { reason: typeof SHOP_CANCEL_REASON | typeof SHOP_RECONCILE_REASON; refNo?: string | null; lines: { itemId: number; qtyDelta: number }[] }, opts: PostOptions = {},
): Promise<PostResult> {
  checkActor(actor);
  requireOwner(actor);
  if (input.lines.length === 0 || input.lines.length > MAX_LINES) throw new RuleError("Nothing to adjust.");
  for (const line of input.lines) {
    if (!Number.isInteger(line.qtyDelta) || line.qtyDelta === 0 || Math.abs(line.qtyDelta) > MAX_QTY) throw new RuleError("Every adjustment needs a quantity.");
  }
  return transaction(db, async (t) => {
    const at = opts.seedAt ?? new Date().toISOString();
    const items: ItemState[] = [];
    for (const line of input.lines) {
      const item = await loadItem(t, line.itemId);
      wholeForShop(item, line.qtyDelta);
      if (item.qty + line.qtyDelta < 0) {
        throw new RuleError(`Cannot remove ${withUnit(-line.qtyDelta, item.unit)} of ${item.name} — only ${withUnit(item.qty, item.unit)} on hand.`);
      }
      items.push(item);
    }
    const docNo = await nextDocNo(t, "ADJ", at);
    const posted: PostedLine[] = [];
    for (const [index, line] of input.lines.entries()) {
      const item = items[index];
      posted.push(
        await writeMovement(
          t, item,
          { itemId: item.id, type: "adjust", qtyDelta: line.qtyDelta, unitCost: item.avg_cost, docNo, at, actor, reason: input.reason, refNo: clean(input.refNo, 60) },
          item.qty + line.qtyDelta, item.avg_cost,
        ),
      );
    }
    return { docNo, duplicate: false, lines: posted };
  });
}

/** "Inventory is right": the shop is sent the difference; the ledger does not move. False when the shop link is off. */
export async function sendShopDifference(db: Db, itemId: number, deltaUnits: number, opts: PostOptions = {}): Promise<boolean> {
  if (!Number.isInteger(deltaUnits) || deltaUnits === 0) throw new RuleError("There is no difference to send.");
  return transaction(db, async (t) => tellShop(t, await loadItem(t, itemId), deltaUnits * 1000, "reconciliation", opts));
}

// ── The cache must equal the ledger ─────────────────────────────────────────

export type Replayed = { qty: number; avgCost: number };

/**
 * Replays every item's movements in id order and rebuilds quantity and average
 * cost with exactly the posting rules: receipts apply the weighted average,
 * cost corrections (adjust with no quantity) set it, everything else changes
 * quantity only.
 */
export async function recompute(db: Db): Promise<Map<number, Replayed>> {
  const result = new Map<number, Replayed>();
  for (const item of await db.all<{ id: number }>("select id from items")) result.set(item.id, { qty: 0, avgCost: 0 });
  const moves = await db.all<{ item_id: number; type: string; qty_delta: number; unit_cost: number | null }>(
    "select item_id, type, qty_delta, unit_cost from movements order by id",
  );
  for (const m of moves) {
    const state = result.get(m.item_id) ?? { qty: 0, avgCost: 0 };
    if (m.type === "receive") {
      state.avgCost = averageAfterReceipt(state.qty, state.avgCost, m.qty_delta, m.unit_cost ?? 0);
    } else if (m.type === "adjust" && m.qty_delta === 0 && m.unit_cost !== null) {
      state.avgCost = round4(m.unit_cost);
    }
    state.qty += m.qty_delta;
    result.set(m.item_id, state);
  }
  return result;
}

export type LedgerDiff = { itemId: number; sku: string; name: string; unit: string; cachedQty: number; ledgerQty: number; cachedAvg: number; ledgerAvg: number };

/** Every item whose cached quantity or average cost differs from the replay. Empty on a healthy system. */
export async function checkLedger(db: Db): Promise<LedgerDiff[]> {
  const replay = await recompute(db);
  const items = await db.all<{ id: number; sku: string; name: string; unit: string; qty: number; avg_cost: number }>(
    "select i.id, i.sku, i.name, u.name as unit, i.qty, i.avg_cost from items i join units u on u.id = i.unit_id order by i.sku",
  );
  const diffs: LedgerDiff[] = [];
  for (const item of items) {
    const ledger = replay.get(item.id) ?? { qty: 0, avgCost: 0 };
    if (ledger.qty !== item.qty || ledger.avgCost !== item.avg_cost) {
      diffs.push({ itemId: item.id, sku: item.sku, name: item.name, unit: item.unit, cachedQty: item.qty, ledgerQty: ledger.qty, cachedAvg: item.avg_cost, ledgerAvg: ledger.avgCost });
    }
  }
  return diffs;
}

/** Overwrites the cache with the replay. Returns how many items were fixed. */
export async function rebuildFromLedger(db: Db, actor: Actor): Promise<number> {
  requireFullOwner(actor);
  return transaction(db, async (t) => {
    const diffs = await checkLedger(t);
    for (const diff of diffs) {
      if (diff.ledgerQty < 0) throw new RuleError(`${diff.name}: the ledger adds up to less than zero, so it cannot be rebuilt automatically.`);
      await t.run("update items set qty = $1, avg_cost = $2 where id = $3", [diff.ledgerQty, diff.ledgerAvg, diff.itemId]);
    }
    return diffs.length;
  });
}
