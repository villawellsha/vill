// SPEC-07 section 8, tests 8 to 11 (this app's side): shop sales and
// cancellations, stock.changed, shortfalls, reconciliation, and the
// "Sold in the shop" flag.
import { beforeEach, describe, expect, it } from "vitest";
import { createItem, updateItem } from "@/lib/items";
import { setUnitWholeOnly } from "@/lib/settings";
import { reconcile, reconciliationView, sellableItems, type ShopVariant } from "@/lib/shop";
import { checkLedger, postAdjustment, postCostCorrection, postCount, postReceipt, postUse, saveCountLine, startCount } from "@/lib/stock";
import { eventsRoute, suiteRoute } from "@/lib/suite/routes";
import { defineSuite, type Suite } from "@/lib/suite/suite";
import type { SuiteRuntime } from "@/lib/suite/types";
import { ENDPOINTS } from "@/lib/suite-endpoints";
import { EVENT_SOURCES, makeHandlers } from "@/lib/suite-handlers";
import { suiteDb } from "@/lib/suite-link";
import { fixture, OWNER, STAFF, type Fixture } from "./helpers";
import { drain, envelope, json, network, outbox, runtime, signedRequest, SUITE_ENV } from "./suite-helpers";

const q = (n: number) => Math.round(n * 1000);

let f: Fixture;
let rt: SuiteRuntime;
let net: ReturnType<typeof network>;
let suite: Suite;
let post: (request: Request) => Promise<Response>;
/** The shop's own stock numbers, by SKU: the stand-in for the shop app. */
let shop: Map<string, number>;
let soap: number;
let honey: number;
let towel: number;

const send = async (type: string, payload: unknown, eventId?: string) => post(await signedRequest("shop", "POST", "/api/suite/events", envelope("shop", type, payload, eventId)));
const qty = async (id: number) => (await f.item(id)).qty;
const events = async () => (await outbox(f.db)).map((row) => ({ target: row.target, type: row.type, ...(JSON.parse(row.payload) as object) }));
const variants = (): ShopVariant[] => [...shop].map(([sku, stock]) => ({ sku, stock, pending_events: 0 }));

beforeEach(async () => {
  f = await fixture();
  shop = new Map();
  // The stub shop: applies stock.changed the way SUITE-CONTRACT says (floor at zero) and answers the variants read.
  net = network((call) => {
    if (call.url.endsWith("/api/suite/variants?linked=1")) return json(200, { variants: variants() });
    if (call.url.endsWith("/api/suite/events")) {
      const event = JSON.parse(call.body) as { type: string; payload: { sku: string; delta: number } };
      if (event.type === "stock.changed") {
        if (!shop.has(event.payload.sku)) return json(422, { error: "rejected", reason: "Unknown SKU" });
        shop.set(event.payload.sku, Math.max(0, shop.get(event.payload.sku)! + event.payload.delta));
      }
    }
    return json(200, { ok: true, duplicate: false });
  });
  rt = runtime(net);
  suite = defineSuite({ app: "stock", version: "0.1.0", db: () => suiteDb(f.db), env: { NODE_ENV: "test", ...SUITE_ENV }, fetch: net.fetch, schedule: () => {} });
  post = eventsRoute(suite, { allow: EVENT_SOURCES, handlers: makeHandlers(() => rt) });

  await setUnitWholeOnly(f.db, OWNER, f.pc, true);
  const base = { categoryId: f.amenities, unitId: f.pc, kind: "consumable" as const, minOnHand: 0, storageNote: null };
  soap = await createItem(f.db, OWNER, { ...base, sku: "SOAP-01", name: "Lavender Soap", soldInShop: true });
  honey = await createItem(f.db, OWNER, { ...base, sku: "HNY-250", name: "Wild Honey 250 g", soldInShop: true });
  towel = await createItem(f.db, OWNER, { ...base, sku: "TWL-01", name: "Guest Towel" }); // not sold in the shop
  // Soap: 10 at 40.00 then 10 at 50.00 -> average 45.00. Honey: 6 at 210.00. Towel: 30 at 95.00.
  await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 40 }, { itemId: honey, qty: q(6), unitCost: 210 }, { itemId: towel, qty: q(30), unitCost: 95 }] }, { suite: rt });
  await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 50 }] }, { suite: rt });
  await f.db.run("delete from suite_outbox"); // start each test with an empty queue
  shop.set("SOAP-01", 20).set("HNY-250", 6);
});

describe("SPEC-07 test 11: decimal items cannot be flagged as sold in the shop", () => {
  it("refuses the flag on a unit that allows decimals, on a reusable item, and on a quantity that is not whole", async () => {
    const base = { categoryId: f.amenities, kind: "consumable" as const, minOnHand: 0, storageNote: null };
    await expect(createItem(f.db, OWNER, { ...base, unitId: f.kg, sku: "COF-01", name: "Coffee", soldInShop: true })).rejects.toThrow(/decimals/i);
    const coffee = await createItem(f.db, OWNER, { ...base, unitId: f.kg, sku: "COF-01", name: "Coffee" });
    await expect(updateItem(f.db, OWNER, coffee, { ...base, unitId: f.kg, sku: "COF-01", name: "Coffee", active: true, soldInShop: true })).rejects.toThrow(/decimals/i);
    await expect(createItem(f.db, OWNER, { ...base, unitId: f.pc, kind: "reusable", sku: "CHR-01", name: "Chair", soldInShop: true })).rejects.toThrow(/consumable/i);

    // A whole-number unit, but half a piece on hand: refused until the quantity is whole.
    await postReceipt(f.db, OWNER, { lines: [{ itemId: towel, qty: q(0.5), unitCost: 95 }] });
    await expect(updateItem(f.db, OWNER, towel, { ...base, unitId: f.pc, sku: "TWL-01", name: "Guest Towel", active: true, soldInShop: true })).rejects.toThrow(/whole/i);
    expect((await f.db.get<{ sold_in_shop: boolean }>("select sold_in_shop from items where id = $1", [towel]))!.sold_in_shop).toBe(false);

    // Once flagged, the item moves in whole numbers only, and its unit cannot be opened to decimals.
    await expect(postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(1.5), unitCost: 40 }] })).rejects.toThrow(/whole/i);
    await expect(postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(0.25) }] })).rejects.toThrow(/whole/i);
    await expect(postAdjustment(f.db, OWNER, { itemId: soap, qtyDelta: q(-0.5), reason: "lost" })).rejects.toThrow(/whole/i);
    await expect(setUnitWholeOnly(f.db, OWNER, f.pc, false)).rejects.toThrow(/sold in the shop/i);
    await expect(updateItem(f.db, OWNER, soap, { ...base, unitId: f.kg, sku: "SOAP-01", name: "Lavender Soap", active: true })).rejects.toThrow(/decimals/i);
    expect(await qty(soap)).toBe(20000);
  });

  it("GET /api/suite/items?sellable=1 lists active, consumable, flagged items with whole quantities, for the shop only", async () => {
    expect(await sellableItems(f.db, "https://stock.test")).toEqual([
      { sku: "HNY-250", name: "Wild Honey 250 g", unit: "pc", quantity: 6, url: `https://stock.test/items/${honey}` },
      { sku: "SOAP-01", name: "Lavender Soap", unit: "pc", quantity: 20, url: `https://stock.test/items/${soap}` },
    ]);
    const GET = suiteRoute(suite, ENDPOINTS.items, ENDPOINTS.items.handler);
    const response = await GET(await signedRequest("shop", "GET", "/api/suite/items?sellable=1"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { items: Record<string, unknown>[] };
    expect(body.items.map((i) => i.sku)).toEqual(["HNY-250", "SOAP-01"]);
    // Exactly the contract's fields: no cost reaches the shop.
    expect(Object.keys(body.items[0]).sort()).toEqual(["name", "quantity", "sku", "unit", "url"]);
    expect((await GET(await signedRequest("shop", "GET", "/api/suite/items"))).status).toBe(400);
    expect((await GET(await signedRequest("book", "GET", "/api/suite/items?sellable=1"))).status).toBe(401);
    expect((await GET(new Request("https://stock.test/api/suite/items?sellable=1"))).status).toBe(401);
  });
});

describe("SPEC-07 test 8: shop sale", () => {
  it("order.placed posts one use per linked line at average cost with the purpose Shop sale and the order code", async () => {
    const response = await send("order.placed", { code: "BL-2612-0007", lines: [{ sku: "SOAP-01", quantity: 2 }, { sku: "HNY-250", quantity: 1 }] });
    expect(response.status).toBe(200);
    const uses = await f.db.all("select item_id, type, qty_delta, unit_cost, purpose, ref_no, booking_code, actor_name from movements where type = 'use' order by id");
    expect(uses).toEqual([
      { item_id: soap, type: "use", qty_delta: -2000, unit_cost: 45, purpose: "shop_sale", ref_no: "BL-2612-0007", booking_code: null, actor_name: "Shop (automatic)" },
      { item_id: honey, type: "use", qty_delta: -1000, unit_cost: 210, purpose: "shop_sale", ref_no: "BL-2612-0007", booking_code: null, actor_name: "Shop (automatic)" },
    ]);
    expect([await qty(soap), await qty(honey)]).toEqual([18000, 5000]);
    expect(await checkLedger(f.db)).toEqual([]);
    expect(await events()).toEqual([]); // nothing goes back to the shop
  });

  it("order.cancelled adds the quantity back as an adjustment with the reason shop order cancelled", async () => {
    await send("order.placed", { code: "BL-2612-0007", lines: [{ sku: "SOAP-01", quantity: 2 }, { sku: "HNY-250", quantity: 1 }] });
    await send("order.cancelled", { code: "BL-2612-0007", lines: [{ sku: "SOAP-01", quantity: 2 }, { sku: "HNY-250", quantity: 1 }] });
    const adjusts = await f.db.all("select item_id, qty_delta, reason, ref_no from movements where type = 'adjust' order by id");
    expect(adjusts).toEqual([
      { item_id: soap, qty_delta: 2000, reason: "shop order cancelled", ref_no: "BL-2612-0007" },
      { item_id: honey, qty_delta: 1000, reason: "shop order cancelled", ref_no: "BL-2612-0007" },
    ]);
    expect([await qty(soap), await qty(honey)]).toEqual([20000, 6000]);
    expect((await f.item(soap)).avg_cost).toBe(45);
    expect(await checkLedger(f.db)).toEqual([]);
    expect(await events()).toEqual([]);
  });

  it("an unlinked line posts nothing, and the event is still accepted", async () => {
    const response = await send("order.placed", { code: "BL-2612-0008", lines: [{ sku: "TWL-01", quantity: 3 }, { sku: "NOPE-99", quantity: 1 }, { sku: "SOAP-01", quantity: 1 }] });
    expect(response.status).toBe(200);
    expect(await qty(towel)).toBe(30000);
    expect(await f.db.all("select item_id, qty_delta from movements where type = 'use'")).toEqual([{ item_id: soap, qty_delta: -1000 }]);
    const shortfalls = await f.db.all("select order_code, sku, quantity from shop_shortfalls order by id");
    expect(shortfalls).toEqual([{ order_code: "BL-2612-0008", sku: "TWL-01", quantity: 3 }, { order_code: "BL-2612-0008", sku: "NOPE-99", quantity: 1 }]);
  });

  it("delivering either event twice changes stock once", async () => {
    const placed = "22222222-2222-4222-8222-222222222222";
    const cancelled = "33333333-3333-4333-8333-333333333333";
    const order = { code: "BL-2612-0009", lines: [{ sku: "SOAP-01", quantity: 4 }] };
    expect(await (await send("order.placed", order, placed)).json()).toEqual({ ok: true, duplicate: false });
    expect(await (await send("order.placed", order, placed)).json()).toEqual({ ok: true, duplicate: true });
    expect(await qty(soap)).toBe(16000);
    expect(await (await send("order.cancelled", order, cancelled)).json()).toEqual({ ok: true, duplicate: false });
    expect(await (await send("order.cancelled", order, cancelled)).json()).toEqual({ ok: true, duplicate: true });
    expect(await qty(soap)).toBe(20000);
    expect((await f.moves(soap)).map((m) => m.qty_delta)).toEqual([10000, 10000, -4000, 4000]);
  });

  it("refuses an order event that cannot be understood, and anything not from the shop", async () => {
    expect((await send("order.placed", { code: "BL-1", lines: [{ sku: "SOAP-01", quantity: 1.5 }] })).status).toBe(422);
    expect((await send("order.placed", { code: "BL-1" })).status).toBe(422);
    const fromBook = await signedRequest("book", "POST", "/api/suite/events", envelope("book", "order.placed", { code: "BL-1", lines: [{ sku: "SOAP-01", quantity: 1 }] }));
    expect((await post(fromBook)).status).toBe(422); // book may send events, but not this one
    expect(await qty(soap)).toBe(20000);
  });
});

describe("SPEC-07 test 9: stock change", () => {
  it("a receipt, an adjustment and a count variance on a linked item each send the signed difference", async () => {
    await postReceipt(f.db, STAFF, { lines: [{ itemId: soap, qty: q(12), unitCost: 44 }, { itemId: towel, qty: q(5), unitCost: 95 }] }, { suite: rt });
    await postAdjustment(f.db, OWNER, { itemId: soap, qtyDelta: q(-3), reason: "damaged" }, { suite: rt });
    await postAdjustment(f.db, OWNER, { itemId: honey, qtyDelta: q(2), reason: "found" }, { suite: rt });
    await postAdjustment(f.db, OWNER, { itemId: towel, qtyDelta: q(-1), reason: "lost" }, { suite: rt });
    await postCostCorrection(f.db, OWNER, { itemId: soap, newCost: 46, reason: "typo" }, { suite: rt });
    const session = await startCount(f.db, STAFF, { scope: "all" });
    await saveCountLine(f.db, session.sessionId, soap, q(27)); // 29 expected: variance -2
    await saveCountLine(f.db, session.sessionId, honey, q(8)); // as expected: nothing to say
    await saveCountLine(f.db, session.sessionId, towel, q(30)); // not linked
    await postCount(f.db, STAFF, session.sessionId, { suite: rt });
    expect(await events()).toEqual([
      { target: "shop", type: "stock.changed", sku: "SOAP-01", delta: 12, reason: "receipt" },
      { target: "shop", type: "stock.changed", sku: "SOAP-01", delta: -3, reason: "adjustment" },
      { target: "shop", type: "stock.changed", sku: "HNY-250", delta: 2, reason: "adjustment" },
      { target: "shop", type: "stock.changed", sku: "SOAP-01", delta: -2, reason: "count" },
    ]);
  });

  it("the event is queued in the posting's own transaction: a refused posting queues nothing", async () => {
    await expect(postReceipt(f.db, STAFF, { lines: [{ itemId: soap, qty: q(5), unitCost: 44 }, { itemId: 999999, qty: q(1), unitCost: 1 }] }, { suite: rt })).rejects.toThrow();
    await expect(postAdjustment(f.db, OWNER, { itemId: soap, qtyDelta: q(-500), reason: "lost" }, { suite: rt })).rejects.toThrow();
    await expect(
      f.db.tx(async (t) => {
        await postReceipt(t, STAFF, { lines: [{ itemId: soap, qty: q(5), unitCost: 44 }] }, { suite: rt });
        throw new Error("the request died");
      }),
    ).rejects.toThrow("the request died");
    expect(await events()).toEqual([]);
    expect(await qty(soap)).toBe(20000);
  });

  it("movements caused by shop events send nothing back, and a plain use sends nothing (no loop)", async () => {
    await send("order.placed", { code: "BL-2612-0010", lines: [{ sku: "SOAP-01", quantity: 2 }] });
    await send("order.cancelled", { code: "BL-2612-0010", lines: [{ sku: "SOAP-01", quantity: 2 }] });
    await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(1) }] }, { suite: rt });
    expect(await events()).toEqual([]);
    expect(net.calls).toEqual([]);
  });

  it("delivered to the shop, the changes keep the two numbers level and the shop never goes below zero", async () => {
    await postReceipt(f.db, STAFF, { lines: [{ itemId: soap, qty: q(12), unitCost: 44 }] }, { suite: rt });
    shop.set("HNY-250", 1); // the shop already sold five that inventory has not heard about
    await postAdjustment(f.db, OWNER, { itemId: honey, qtyDelta: q(-4), reason: "damaged" }, { suite: rt });
    expect(await drain(f.db, rt)).toMatchObject({ sent: 2, failed: 0 });
    expect(shop.get("SOAP-01")).toBe(32);
    expect(shop.get("HNY-250")).toBe(0);
    expect((await outbox(f.db)).map((row) => row.status)).toEqual(["sent", "sent"]);
  });

  it("with the shop link off nothing is queued", async () => {
    const off = runtime(net, { ...SUITE_ENV, SUITE_URL_SHOP: undefined });
    await postReceipt(f.db, STAFF, { lines: [{ itemId: soap, qty: q(12), unitCost: 44 }] }, { suite: off });
    expect(await events()).toEqual([]);
  });
});

describe("SPEC-07 test 10: shortfall and reconciliation", () => {
  // Inventory has 6 honey; the shop believed it had 10 and sold 8.
  const sellTooMuch = async () => {
    shop.set("HNY-250", 10 - 8);
    return send("order.placed", { code: "BL-2612-0011", lines: [{ sku: "HNY-250", quantity: 8 }] });
  };

  it("a sale larger than the inventory quantity is accepted, recorded as a shortfall, and appears in reconciliation", async () => {
    const response = await sellTooMuch();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, duplicate: false });
    // What was there is used; the rest is the shortfall.
    expect(await qty(honey)).toBe(0);
    expect(await f.db.all("select item_id, qty_delta, purpose from movements where type = 'use'")).toEqual([{ item_id: honey, qty_delta: -6000, purpose: "shop_sale" }]);
    expect(await f.db.all("select order_code, sku, item_id, quantity, resolved_at from shop_shortfalls")).toEqual([
      { order_code: "BL-2612-0011", sku: "HNY-250", item_id: honey, quantity: 2, resolved_at: null },
    ]);
    const view = await reconciliationView(f.db, variants());
    expect(view.differences).toEqual([{ itemId: honey, sku: "HNY-250", name: "Wild Honey 250 g", unit: "pc", inventory: 0, shop: 2, difference: -2, shortfall: 2 }]);
    expect(view.shortfalls.map((s) => [s.orderCode, s.sku, s.quantity])).toEqual([["BL-2612-0011", "HNY-250", 2]]);
    expect(view.waiting).toEqual([]);
    expect(await checkLedger(f.db)).toEqual([]);
  });

  it("\"Inventory is right\" sends the difference to the shop and brings the two numbers level", async () => {
    await sellTooMuch();
    const result = await reconcile(f.db, rt, OWNER, honey, "inventory");
    expect(result.message).toMatch(/shop/i);
    expect(await events()).toEqual([{ target: "shop", type: "stock.changed", sku: "HNY-250", delta: -2, reason: "reconciliation" }]);
    expect(await qty(honey)).toBe(0); // inventory did not move
    // Until the shop has heard, the item waits instead of showing as a difference.
    expect((await reconciliationView(f.db, variants())).waiting.map((w) => w.sku)).toEqual(["HNY-250"]);
    await drain(f.db, rt);
    expect(shop.get("HNY-250")).toBe(0);
    const view = await reconciliationView(f.db, variants());
    expect([view.differences, view.waiting, view.shortfalls]).toEqual([[], [], []]);
  });

  it("\"Shop is right\" posts an adjustment with the reason shop reconciliation and brings the two numbers level", async () => {
    await sellTooMuch();
    await reconcile(f.db, rt, OWNER, honey, "shop");
    expect(await qty(honey)).toBe(2000);
    expect(await f.db.all("select qty_delta, reason, actor_name from movements where type = 'adjust'")).toEqual([{ qty_delta: 2000, reason: "shop reconciliation", actor_name: "Olive" }]);
    expect(await events()).toEqual([]); // the shop is already right: nothing is sent
    const view = await reconciliationView(f.db, variants());
    expect([view.differences, view.waiting, view.shortfalls]).toEqual([[], [], []]);
    expect(await checkLedger(f.db)).toEqual([]);
  });

  it("refuses to reconcile for staff, while events are pending, or when the shop does not answer", async () => {
    await sellTooMuch();
    await expect(reconcile(f.db, rt, STAFF, honey, "shop")).rejects.toThrow(/owner/i);
    await postReceipt(f.db, OWNER, { lines: [{ itemId: honey, qty: q(1), unitCost: 210 }] }, { suite: rt }); // queued, not delivered
    await expect(reconcile(f.db, rt, OWNER, honey, "shop")).rejects.toThrow(/waiting|pending/i);
    await drain(f.db, rt);
    net.respond(() => json(500, { error: "server_error" }));
    await expect(reconcile(f.db, rt, OWNER, honey, "inventory")).rejects.toThrow(/did not answer/i);
    expect(await qty(honey)).toBe(1000);
  });

  it("a cancelled order gives back only what inventory actually took, and settles its shortfall", async () => {
    await sellTooMuch();
    shop.set("HNY-250", 10); // the shop puts its eight back
    await send("order.cancelled", { code: "BL-2612-0011", lines: [{ sku: "HNY-250", quantity: 8 }] });
    expect(await qty(honey)).toBe(6000);
    const view = await reconciliationView(f.db, variants());
    expect(view.shortfalls).toEqual([]);
    expect(view.differences).toEqual([{ itemId: honey, sku: "HNY-250", name: "Wild Honey 250 g", unit: "pc", inventory: 6, shop: 10, difference: -4, shortfall: 0 }]);
  });

  it("a count posted in inventory is always pushed to the shop", async () => {
    const session = await startCount(f.db, STAFF, { scope: "all" });
    await saveCountLine(f.db, session.sessionId, soap, q(17));
    await postCount(f.db, STAFF, session.sessionId, { suite: rt });
    await drain(f.db, rt);
    expect(shop.get("SOAP-01")).toBe(17);
    expect((await reconciliationView(f.db, variants())).differences).toEqual([]);
  });
});
