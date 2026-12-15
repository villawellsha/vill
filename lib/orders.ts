// Order rules (spec section 4). Every function takes the database first and
// can be tested without the UI. Server side only.
import { z } from "zod";
import { brand } from "./brand";
import { RuleError, writeTx, type Db } from "./db-core";
import { manilaDay, manilaDayRange } from "./format";
import { findProvince, isValidPlace } from "./ph";
import { getSettings } from "./settings";
import { orderTotals, regionGroupFor } from "./shipping";
import { shopRuntime, suiteDb } from "./suite-core";
import { enqueueEvent } from "./suite/outbox";
import type { SuiteRuntime } from "./suite/types";
import type { OrderStatus, PaymentMethod, RegionGroup } from "./types";

export const MAX_QTY = 20;

// ── Checkout input ──────────────────────────────────────────────────────────
// Only customer details, variant ids and quantities are read. Anything else
// the browser sends (prices, names, totals) is dropped here.
export const checkoutSchema = z
  .object({
    name: z.string().trim().min(1, "Enter your name.").max(100, "That name is too long."),
    mobile: z
      .string()
      .transform((v) => v.replace(/[\s\-().]/g, ""))
      .refine((v) => /^(09\d{9}|\+639\d{9})$/.test(v), "Enter a mobile number like 0917 123 4567.")
      .transform((v) => (v.startsWith("+63") ? `0${v.slice(3)}` : v)),
    province: z.string().refine((v) => !!findProvince(v) && !!regionGroupFor(v), "Choose your province."),
    city: z.string().min(1, "Choose your city or municipality.").max(100),
    address: z.string().trim().min(1, "Enter your house number, street and barangay.").max(300, "That address is too long."),
    notes: z.string().trim().max(500, "Delivery notes are too long.").default(""),
    paymentMethod: z.enum(["cod", "gcash"], "Choose how you will pay."),
    gcashRef: z.string().trim().default(""),
    items: z
      .array(
        z.object({
          variantId: z.number().int().positive(),
          qty: z.number().int("Quantity must be a whole number.").min(1, "Quantity must be at least 1.").max(MAX_QTY, `You can order up to ${MAX_QTY} of one item.`),
        }),
      )
      .min(1, "Your cart is empty.")
      .max(50, "That is too many different items for one order."),
    idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/, "Please reload the page and try again."),
  })
  .superRefine((value, ctx) => {
    if (findProvince(value.province) && !isValidPlace(value.province, value.city)) {
      ctx.addIssue({ code: "custom", path: ["city"], message: "Choose a city or municipality in that province." });
    }
    if (value.paymentMethod === "gcash" && !/^[A-Za-z0-9]{8,20}$/.test(value.gcashRef)) {
      ctx.addIssue({ code: "custom", path: ["gcashRef"], message: "Enter the GCash reference: 8 to 20 letters or digits, no spaces." });
    }
    if (value.paymentMethod === "cod" && value.gcashRef !== "") {
      ctx.addIssue({ code: "custom", path: ["gcashRef"], message: "Cash on delivery does not take a GCash reference." });
    }
  });

export type Shortage = { variantId: number; productName: string; variantName: string; requested: number; available: number };

export type PlaceResult =
  | { ok: true; code: string; orderId: number; duplicate: boolean }
  | { ok: false; reason: "invalid"; message: string; fieldErrors: Record<string, string> }
  | { ok: false; reason: "unavailable"; message: string; variantIds: number[] }
  | { ok: false; reason: "stock"; message: string; shortages: Shortage[] };

/** Thrown inside the transaction so that everything is rolled back. */
class Rejected extends Error {
  constructor(readonly result: Extract<PlaceResult, { ok: false }>) {
    super(result.message);
  }
}

/** "BL-2612-0001": prefix, Manila year and month, then a sequence that restarts each month. Call inside the order transaction. */
export async function nextOrderCode(db: Db, now: Date): Promise<string> {
  const day = manilaDay(now); // YYYY-MM-DD in Manila
  const prefix = `${brand.orderPrefix}-${day.slice(2, 4)}${day.slice(5, 7)}-`;
  const row = await db.get<{ last: number | null }>(
    "select max(substr(code, $2::int)::int) as last from orders where code like $1",
    [`${prefix}%`, prefix.length + 1],
  );
  return prefix + String((row?.last ?? 0) + 1).padStart(4, "0");
}

/**
 * The whole payload of `order.placed` and `order.cancelled` (SUITE-CONTRACT):
 * the order code and, per linked line, SKU and quantity. Built from these two
 * things only, so no customer detail can ever be in it.
 */
function orderEventPayload(code: string, lines: { sku: string; qty: number }[]): { code: string; lines: { sku: string; quantity: number }[] } {
  return { code, lines: lines.map((line) => ({ sku: line.sku, quantity: line.qty })) };
}

type VariantForOrder = {
  variant_id: number;
  variant_name: string;
  variant_active: boolean;
  sku: string;
  linked: boolean;
  product_id: number;
  product_name: string;
  price: number;
  product_active: boolean;
};

const placeholders = (count: number, from = 1) => Array.from({ length: count }, (_, i) => `$${i + from}`).join(", ");

/**
 * Places an order (spec 4.1) in one write transaction: checks the variants,
 * takes the stock with a conditional UPDATE, prices the order from the
 * database, then stores the order and its snapshots. All or nothing.
 *
 * SPEC-07 6.3: the shop stays the gatekeeper (the stock rule above is
 * unchanged). When the order has lines for variants linked to inventory, one
 * `order.placed` event with only those lines is queued for `stock` in the same
 * transaction: SKU and quantity, never anything about the customer. With
 * SUITE_URL_STOCK unset nothing is queued and nothing else differs.
 */
export async function placeOrder(db: Db, raw: unknown, now: Date = new Date(), rt: SuiteRuntime = shopRuntime()): Promise<PlaceResult> {
  const parsed = checkoutSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "form");
      fieldErrors[field] ??= issue.message;
    }
    return { ok: false, reason: "invalid", message: Object.values(fieldErrors)[0] ?? "Please check the form.", fieldErrors };
  }
  const input = parsed.data;
  const province = findProvince(input.province)!;
  const group = regionGroupFor(input.province)!;

  // The same variant on two lines counts as one line.
  const wanted = new Map<number, number>();
  for (const item of input.items) wanted.set(item.variantId, (wanted.get(item.variantId) ?? 0) + item.qty);
  const lines = [...wanted].map(([variantId, qty]) => ({ variantId, qty })).sort((a, b) => a.variantId - b.variantId);
  if (lines.some((line) => line.qty > MAX_QTY)) {
    const message = `You can order up to ${MAX_QTY} of one item.`;
    return { ok: false, reason: "invalid", message, fieldErrors: { items: message } };
  }

  try {
    return await writeTx(db, async (t) => {
      // A second submit with the same key gets the first order back.
      const existing = await t.get<{ id: number; code: string }>("select id, code from orders where idempotency_key = $1", [input.idempotencyKey]);
      if (existing) return { ok: true, code: existing.code, orderId: existing.id, duplicate: true };

      // 1. Every variant and its product must exist and be on sale.
      const found = await t.all<VariantForOrder>(
        `select v.id as variant_id, v.name as variant_name, v.active as variant_active, v.sku, v.linked,
                p.id as product_id, p.name as product_name, p.price, p.active as product_active
           from variants v join products p on p.id = v.product_id
          where v.id in (${placeholders(lines.length)})`,
        lines.map((line) => line.variantId),
      );
      const byId = new Map(found.map((row) => [row.variant_id, row]));
      const gone = lines.filter((line) => {
        const row = byId.get(line.variantId);
        return !row || !row.variant_active || !row.product_active;
      });
      if (gone.length > 0) {
        throw new Rejected({
          ok: false,
          reason: "unavailable",
          message: gone.length === 1 ? "One item in your cart is no longer sold. We removed it." : "Some items in your cart are no longer sold. We removed them.",
          variantIds: gone.map((line) => line.variantId),
        });
      }

      // 2. Take the stock. The WHERE clause makes it impossible to go below zero.
      const shortages: Shortage[] = [];
      for (const line of lines) {
        const taken = await t.run("update variants set stock = stock - $1 where id = $2 and stock >= $1", [line.qty, line.variantId]);
        if (taken.rowCount === 0) {
          const row = byId.get(line.variantId)!;
          const left = await t.get<{ stock: number }>("select stock from variants where id = $1", [line.variantId]);
          shortages.push({ variantId: line.variantId, productName: row.product_name, variantName: row.variant_name, requested: line.qty, available: left?.stock ?? 0 });
        }
      }
      if (shortages.length > 0) {
        const first = shortages[0];
        const what = `${first.productName} (${first.variantName})`;
        const message =
          first.available === 0 ? `${what} just sold out.` : `Only ${first.available} left of ${what}.`;
        throw new Rejected({ ok: false, reason: "stock", message: `${message} We updated your cart; nothing was ordered yet.`, shortages });
      }

      // 3. Price the order from the database.
      const subtotal = lines.reduce((sum, line) => sum + byId.get(line.variantId)!.price * line.qty, 0);
      const totals = orderTotals(subtotal, group, await getSettings(t));

      // 4. Store the order and its snapshots.
      const code = await nextOrderCode(t, now);
      const at = now.toISOString();
      const order = await t.get<{ id: number }>(
        `insert into orders (code, customer_name, mobile, province, city, address, notes, region_group, payment_method, gcash_ref,
                             subtotal, shipping_fee, total, status, idempotency_key, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'new', $14, $15, $15) returning id`,
        [code, input.name, input.mobile, province.name, input.city, input.address, input.notes, group, input.paymentMethod,
          input.paymentMethod === "gcash" ? input.gcashRef : null, totals.subtotal, totals.shippingFee, totals.total, input.idempotencyKey, at],
      );
      // 5. Tell inventory about the linked lines (queued here, sent after the response).
      const linkedLines = lines.filter((line) => byId.get(line.variantId)!.linked && byId.get(line.variantId)!.sku !== "");
      const queued =
        linkedLines.length > 0 &&
        (await enqueueEvent(suiteDb(t), { target: "stock", type: "order.placed", payload: orderEventPayload(code, linkedLines.map((line) => ({ sku: byId.get(line.variantId)!.sku, qty: line.qty }))) }, rt)) !== null;
      for (const line of lines) {
        const row = byId.get(line.variantId)!;
        // `suite_sku` remembers that this line was reported, so a cancellation gives back exactly that.
        await t.run(
          "insert into order_items (order_id, product_id, variant_id, name_snapshot, variant_snapshot, price_snapshot, qty, suite_sku) values ($1, $2, $3, $4, $5, $6, $7, $8)",
          [order!.id, row.product_id, row.variant_id, row.product_name, row.variant_name, row.price, line.qty, queued && linkedLines.includes(line) ? row.sku : null],
        );
      }
      return { ok: true, code, orderId: order!.id, duplicate: false };
    });
  } catch (error) {
    if (error instanceof Rejected) return error.result;
    throw error;
  }
}

// ── Status flow (spec 4.4) ──────────────────────────────────────────────────
export type OrderAction = "confirm" | "ship" | "deliver" | "cancel";

export const TRANSITIONS: Record<OrderAction, { from: OrderStatus[]; to: OrderStatus; label: string }> = {
  confirm: { from: ["new"], to: "confirmed", label: "Confirm" },
  ship: { from: ["confirmed"], to: "shipped", label: "Mark shipped" },
  deliver: { from: ["shipped"], to: "delivered", label: "Mark delivered" },
  cancel: { from: ["new", "confirmed", "shipped"], to: "cancelled", label: "Cancel order" },
};
const ACTION_ORDER: OrderAction[] = ["confirm", "ship", "deliver", "cancel"];

export const isOrderAction = (value: unknown): value is OrderAction =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(TRANSITIONS, value);

/** The buttons an order in this status may show. */
export const allowedActions = (status: OrderStatus): OrderAction[] => ACTION_ORDER.filter((action) => TRANSITIONS[action].from.includes(status));

/**
 * Moves an order along the status table; anything else throws a RuleError.
 * Cancelling returns each item's quantity to its variant, once (spec 4.5),
 * and in the same step queues one `order.cancelled` for inventory with the
 * lines that were reported when the order was placed (SPEC-07 6.3).
 */
export async function applyOrderAction(db: Db, orderId: number, action: OrderAction, now: Date = new Date(), rt: SuiteRuntime = shopRuntime()): Promise<OrderStatus> {
  if (!isOrderAction(action)) throw new RuleError("That is not something an order can do.");
  const rule = TRANSITIONS[action];
  return writeTx(db, async (t) => {
    const order = await t.get<{ code: string; status: OrderStatus; restocked_at: string | null }>("select code, status, restocked_at from orders where id = $1", [orderId]);
    if (!order) throw new RuleError("That order does not exist.");
    if (!rule.from.includes(order.status)) {
      throw new RuleError(`This order is ${order.status}, so "${rule.label}" is not allowed. Reload the page to see its current status.`);
    }
    const at = now.toISOString();
    let restockedAt = order.restocked_at;
    if (action === "cancel" && !restockedAt) {
      const items = await t.all<{ variant_id: number; qty: number; suite_sku: string | null }>("select variant_id, qty, suite_sku from order_items where order_id = $1 order by id", [orderId]);
      for (const item of items) await t.run("update variants set stock = stock + $1 where id = $2", [item.qty, item.variant_id]);
      const reported = items.filter((item) => item.suite_sku !== null).map((item) => ({ sku: item.suite_sku!, qty: item.qty }));
      if (reported.length > 0) await enqueueEvent(suiteDb(t), { target: "stock", type: "order.cancelled", payload: orderEventPayload(order.code, reported) }, rt);
      restockedAt = at;
    }
    await t.run("update orders set status = $1, restocked_at = $2, updated_at = $3 where id = $4", [rule.to, restockedAt, at, orderId]);
    return rule.to;
  });
}

export async function saveAdminNotes(db: Db, orderId: number, notes: string, now: Date = new Date()): Promise<void> {
  const text = notes.trim();
  if (text.length > 2000) throw new RuleError("Notes are too long (2,000 characters at most).");
  const saved = await writeTx(db, (t) =>
    t.run("update orders set admin_notes = $1, updated_at = $2 where id = $3", [text === "" ? null : text, now.toISOString(), orderId]),
  );
  if (saved.rowCount === 0) throw new RuleError("That order does not exist.");
}

// ── Reading orders. Order screens read only the snapshots. ──────────────────
export type OrderRow = {
  id: number;
  code: string;
  customer_name: string;
  mobile: string;
  province: string;
  city: string;
  address: string;
  notes: string;
  region_group: RegionGroup;
  payment_method: PaymentMethod;
  gcash_ref: string | null;
  subtotal: number;
  shipping_fee: number;
  total: number;
  status: OrderStatus;
  admin_notes: string | null;
  restocked_at: string | null;
  created_at: string;
  updated_at: string;
};
export type OrderItemRow = { id: number; name_snapshot: string; variant_snapshot: string; price_snapshot: number; qty: number };
export type OrderWithItems = OrderRow & { items: OrderItemRow[] };

const ORDER_COLUMNS = `id, code, customer_name, mobile, province, city, address, notes, region_group, payment_method, gcash_ref,
  subtotal, shipping_fee, total, status, admin_notes, restocked_at, created_at, updated_at`;

export async function getOrderByCode(db: Db, code: string): Promise<OrderWithItems | null> {
  const order = await db.get<OrderRow>(`select ${ORDER_COLUMNS} from orders where code = $1`, [code]);
  if (!order) return null;
  const items = await db.all<OrderItemRow>("select id, name_snapshot, variant_snapshot, price_snapshot, qty from order_items where order_id = $1 order by id", [order.id]);
  return { ...order, items };
}

export const ORDER_STATUSES: OrderStatus[] = ["new", "confirmed", "shipped", "delivered", "cancelled"];

/** Newest first. `q` matches the code, the customer's name or the mobile number. */
export async function listOrders(db: Db, filter: { status?: string; q?: string } = {}): Promise<OrderRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status && (ORDER_STATUSES as string[]).includes(filter.status)) {
    params.push(filter.status);
    where.push(`status = $${params.length}`);
  }
  const q = filter.q?.trim();
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, "\\$&")}%`);
    const n = params.length;
    const digits = q.replace(/[\s\-+]/g, "");
    let mobile = "";
    if (/^\d{3,}$/.test(digits)) {
      params.push(`%${digits.replace(/^63/, "0")}%`);
      mobile = ` or mobile like $${params.length}`;
    }
    where.push(`(code ilike $${n} or customer_name ilike $${n} or mobile like $${n}${mobile})`);
  }
  return db.all<OrderRow>(
    `select ${ORDER_COLUMNS} from orders ${where.length ? `where ${where.join(" and ")}` : ""} order by created_at desc, id desc limit 500`,
    params,
  );
}

export type Dashboard = {
  day: string;
  todayOrders: OrderRow[];
  todayRevenue: number;
  newCount: number;
  lowStock: { variant_id: number; product_id: number; product_name: string; variant_name: string; stock: number }[];
};

/** Today is the Manila calendar day. Revenue leaves out cancelled orders. */
export async function getDashboard(db: Db, now: Date = new Date()): Promise<Dashboard> {
  const day = manilaDay(now);
  const { start, end } = manilaDayRange(day);
  const settings = await getSettings(db);
  const todayOrders = await db.all<OrderRow>(
    `select ${ORDER_COLUMNS} from orders where created_at >= $1 and created_at < $2 order by created_at desc, id desc`,
    [start, end],
  );
  const pending = await db.get<{ n: number }>("select count(*)::int as n from orders where status = 'new'");
  const lowStock = await db.all<Dashboard["lowStock"][number]>(
    `select v.id as variant_id, p.id as product_id, p.name as product_name, v.name as variant_name, v.stock
       from variants v join products p on p.id = v.product_id
      where v.active and p.active and v.stock <= $1
      order by v.stock, p.name, v.name`,
    [settings.lowStockThreshold],
  );
  return {
    day,
    todayOrders,
    todayRevenue: todayOrders.filter((o) => o.status !== "cancelled").reduce((sum, o) => sum + o.total, 0),
    newCount: pending?.n ?? 0,
    lowStock,
  };
}
