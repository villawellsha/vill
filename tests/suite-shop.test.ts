// SPEC-07 section 6.3, the shop's side (tests 8 and 9 from the shop side, and
// the privacy rule). Written before the code it tests. Inventory is a stub.
import { beforeEach, describe, expect, it } from "vitest";
import { applyOrderAction, placeOrder } from "@/lib/orders";
import { getAdminProduct, saveProduct } from "@/lib/products-admin";
import { suiteDb } from "@/lib/suite-core";
import { linkedVariants, refreshLinks, STOCK_ITEMS_PATH } from "@/lib/suite-links";
import { shopEventsRoute, variantsRoute } from "@/lib/suite-routes";
import { drainOutbox } from "@/lib/suite/outbox";
import type { SuiteRuntime } from "@/lib/suite/types";
import { addProduct, checkout, count, stockOf, testDb } from "./helpers";
import { aloneEnv, envelope, json, linkedEnv, NOW, outbox, runtimeOf, shopSuite, signedRequest, stubNetwork, type Network } from "./suite-helpers";

const t = testDb();
let net: Network;
let rt: SuiteRuntime;

/** What inventory answers to GET /api/suite/items?sellable=1. */
function stockSells(items: { sku: string; quantity?: number }[]) {
  net.respond((call) => {
    if (call.url.endsWith(STOCK_ITEMS_PATH)) {
      return json(200, { items: items.map((i, n) => ({ sku: i.sku, name: `Item ${n}`, unit: "pc", quantity: i.quantity ?? 10, url: `https://stock.test/items/${n + 1}` })) });
    }
    return json(200, { ok: true, duplicate: false });
  });
}

const skuOf = async (variantId: number) => (await t.db.get<{ sku: string }>("select sku from variants where id = $1", [variantId]))!.sku;
const isLinked = async (variantId: number) => (await t.db.get<{ linked: boolean }>("select linked from variants where id = $1", [variantId]))!.linked;

/** Two products: the first variant of each is sold from the stockroom, the rest are not. */
async function catalogue() {
  const a = await addProduct(t.db, { variants: [{ name: "Small", stock: 10 }, { name: "Large", stock: 10 }] });
  const b = await addProduct(t.db, { variants: [{ name: "Standard", stock: 5 }] });
  const [linkedA, plainA] = a.variantIds;
  const [linkedB] = b.variantIds;
  stockSells([{ sku: await skuOf(linkedA) }, { sku: await skuOf(linkedB) }, { sku: "NOT-IN-THE-SHOP" }]);
  await refreshLinks(t.db, rt);
  return { linkedA, plainA, linkedB, productA: a.id };
}

beforeEach(() => {
  net = stubNetwork();
  rt = runtimeOf("shop", linkedEnv(), net);
});

describe("linked variants", () => {
  it("marks a variant linked when its SKU is one inventory sells in the shop, and keeps the marker in the database", async () => {
    const { linkedA, plainA, linkedB } = await catalogue();
    expect([await isLinked(linkedA), await isLinked(plainA), await isLinked(linkedB)]).toEqual([true, false, true]);
    expect((await t.db.get<{ stock_url: string }>("select stock_url from variants where id = $1", [linkedA]))!.stock_url).toBe("https://stock.test/items/1");
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0].url).toBe("https://stock.test/api/suite/items?sellable=1");
    expect(net.calls[0].headers["x-suite-app"]).toBe("shop");
  });

  it("unlinks a variant inventory no longer sells, and never links a variant with an empty SKU", async () => {
    const { linkedA, linkedB } = await catalogue();
    await t.db.run("update variants set sku = '' where id = $1", [linkedB]);
    stockSells([{ sku: "" }, { sku: "SOMETHING-ELSE" }]);
    await refreshLinks(t.db, rt);
    expect([await isLinked(linkedA), await isLinked(linkedB)]).toEqual([false, false]);
  });

  it("keeps the markers it has when inventory does not answer", async () => {
    const { linkedA } = await catalogue();
    net.respond(() => {
      throw new Error("connection refused");
    });
    const result = await refreshLinks(t.db, rt);
    expect(result.stale).toBe(true);
    expect(await isLinked(linkedA)).toBe(true);
  });

  it("links only one variant when two carry the same SKU", async () => {
    const p = await addProduct(t.db, { variants: [{ name: "One", stock: 1 }, { name: "Two", stock: 1 }] });
    await t.db.run("update variants set sku = 'SAME-1' where product_id = $1", [p.id]);
    stockSells([{ sku: "SAME-1" }]);
    await refreshLinks(t.db, rt);
    expect([await isLinked(p.variantIds[0]), await isLinked(p.variantIds[1])]).toEqual([true, false]);
  });
});

describe("order.placed (test 8, shop side)", () => {
  it("queues one event to inventory with only the linked lines, in the order's own transaction", async () => {
    const { linkedA, plainA, linkedB } = await catalogue();
    const placed = await placeOrder(t.db, checkout([{ variantId: plainA, qty: 3 }, { variantId: linkedB, qty: 1 }, { variantId: linkedA, qty: 2 }]), NOW, rt);
    if (!placed.ok) throw new Error(placed.message);
    const rows = await outbox(t.db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ target: "stock", type: "order.placed", status: "pending" });
    expect(JSON.parse(rows[0].payload)).toEqual({ code: placed.code, lines: [{ sku: await skuOf(linkedA), quantity: 2 }, { sku: await skuOf(linkedB), quantity: 1 }] });
    // The shop is still the gatekeeper: its own stock went down for every line.
    expect([await stockOf(t.db, linkedA), await stockOf(t.db, plainA), await stockOf(t.db, linkedB)]).toEqual([8, 7, 4]);
  });

  it("queues nothing for an order with no linked line", async () => {
    const { plainA } = await catalogue();
    const placed = await placeOrder(t.db, checkout([{ variantId: plainA, qty: 1 }]), NOW, rt);
    expect(placed.ok).toBe(true);
    expect(await outbox(t.db)).toHaveLength(0);
  });

  it("never oversells a linked variant, and a refused order queues nothing", async () => {
    const { linkedB } = await catalogue();
    const refused = await placeOrder(t.db, checkout([{ variantId: linkedB, qty: 6 }]), NOW, rt);
    expect(refused).toMatchObject({ ok: false, reason: "stock" });
    expect(await stockOf(t.db, linkedB)).toBe(5);
    expect(await count(t.db, "orders")).toBe(0);
    expect(await outbox(t.db)).toHaveLength(0);
  });

  it("the event disappears with the order when the transaction rolls back", async () => {
    const { linkedA } = await catalogue();
    await expect(
      t.db.tx(async (outer) => {
        const placed = await placeOrder(outer, checkout([{ variantId: linkedA, qty: 1 }]), NOW, rt);
        expect(placed.ok).toBe(true);
        expect(await outbox(outer)).toHaveLength(1);
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    expect(await count(t.db, "orders")).toBe(0);
    expect(await outbox(t.db)).toHaveLength(0);
    expect(await stockOf(t.db, linkedA)).toBe(10);
  });

  it("a repeated submit with the same key queues the event once", async () => {
    const { linkedA } = await catalogue();
    const form = checkout([{ variantId: linkedA, qty: 1 }]);
    await placeOrder(t.db, form, NOW, rt);
    const again = await placeOrder(t.db, form, NOW, rt);
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(await outbox(t.db)).toHaveLength(1);
  });

  it("delivers the event to inventory as a signed POST and marks it sent", async () => {
    const { linkedA } = await catalogue();
    const placed = await placeOrder(t.db, checkout([{ variantId: linkedA, qty: 2 }]), NOW, rt);
    if (!placed.ok) throw new Error(placed.message);
    net.calls.length = 0;
    const result = await drainOutbox(suiteDb(t.db), rt);
    expect(result.sent).toBe(1);
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0]).toMatchObject({ url: "https://stock.test/api/suite/events", method: "POST" });
    const sent = JSON.parse(net.calls[0].body);
    expect(sent).toMatchObject({ source: "shop", type: "order.placed", payload: { code: placed.code, lines: [{ sku: await skuOf(linkedA), quantity: 2 }] } });
    expect((await outbox(t.db))[0].status).toBe("sent");
  });
});

describe("order.cancelled (test 8, shop side)", () => {
  it("queues one event with the same linked lines, once, and returns the shop's own stock once", async () => {
    const { linkedA, plainA } = await catalogue();
    const placed = await placeOrder(t.db, checkout([{ variantId: linkedA, qty: 2 }, { variantId: plainA, qty: 1 }]), NOW, rt);
    if (!placed.ok) throw new Error(placed.message);
    await applyOrderAction(t.db, placed.orderId, "confirm", NOW, rt);
    await applyOrderAction(t.db, placed.orderId, "cancel", NOW, rt);
    await expect(applyOrderAction(t.db, placed.orderId, "cancel", NOW, rt)).rejects.toThrow();
    const rows = await outbox(t.db);
    expect(rows.map((r) => r.type)).toEqual(["order.placed", "order.cancelled"]);
    expect(JSON.parse(rows[1].payload)).toEqual({ code: placed.code, lines: [{ sku: await skuOf(linkedA), quantity: 2 }] });
    expect([await stockOf(t.db, linkedA), await stockOf(t.db, plainA)]).toEqual([10, 10]);
  });

  it("queues nothing when the order had no linked line", async () => {
    const { plainA } = await catalogue();
    const placed = await placeOrder(t.db, checkout([{ variantId: plainA, qty: 1 }]), NOW, rt);
    if (!placed.ok) throw new Error(placed.message);
    await applyOrderAction(t.db, placed.orderId, "cancel", NOW, rt);
    expect(await outbox(t.db)).toHaveLength(0);
  });

  it("gives back only what was reported: a variant linked after the order is not in the cancellation", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 5 }] });
    const placed = await placeOrder(t.db, checkout([{ variantId: p.variantIds[0], qty: 2 }]), NOW, rt);
    if (!placed.ok) throw new Error(placed.message);
    stockSells([{ sku: await skuOf(p.variantIds[0]) }]);
    await refreshLinks(t.db, rt);
    expect(await isLinked(p.variantIds[0])).toBe(true);
    await applyOrderAction(t.db, placed.orderId, "cancel", NOW, rt);
    expect(await outbox(t.db)).toHaveLength(0);
  });
});

describe("privacy: nothing about the customer leaves the shop", () => {
  // The checkout helper's customer: Juana Dela Cruz, 0917 123 4567, 12 Mabini St, Brgy. Uno, Quezon City, Metro Manila.
  const SECRETS = ["Juana", "Dela Cruz", "09171234567", "0917 123 4567", "9171234567", "Mabini", "Brgy", "Quezon", "Leave at the gate", "GC12345678", "metro", "Metro", "gcash"];

  it("no event carries the customer's name, mobile, address, notes or payment reference", async () => {
    const { linkedA } = await catalogue();
    const placed = await placeOrder(t.db, checkout([{ variantId: linkedA, qty: 1 }], { paymentMethod: "gcash", gcashRef: "GC12345678", notes: "Leave at the gate" }), NOW, rt);
    if (!placed.ok) throw new Error(placed.message);
    await applyOrderAction(t.db, placed.orderId, "cancel", NOW, rt);
    net.calls.length = 0;
    await drainOutbox(suiteDb(t.db), rt);
    await drainOutbox(suiteDb(t.db), rt);
    const rows = await outbox(t.db);
    expect(rows).toHaveLength(2);
    expect(net.calls).toHaveLength(2);
    const payloads = [...rows.map((r) => JSON.parse(r.payload)), ...net.calls.map((c) => JSON.parse(c.body).payload)];
    for (const payload of payloads) {
      // Exactly the contract's fields and nothing else.
      expect(Object.keys(payload).sort()).toEqual(["code", "lines"]);
      for (const line of payload.lines) expect(Object.keys(line).sort()).toEqual(["quantity", "sku"]);
      for (const secret of SECRETS) expect(JSON.stringify(payload)).not.toContain(secret);
    }
    for (const call of net.calls) {
      expect(Object.keys(JSON.parse(call.body)).sort()).toEqual(["created_at", "event_id", "payload", "source", "type"]);
      for (const secret of SECRETS) expect(call.url).not.toContain(secret);
    }
  });

  it("no suite response carries them either", async () => {
    const { linkedA } = await catalogue();
    const { suite } = shopSuite(() => t.db, linkedEnv(), net);
    await placeOrder(t.db, checkout([{ variantId: linkedA, qty: 1 }], { paymentMethod: "gcash", gcashRef: "GC12345678", notes: "Leave at the gate" }), NOW, rt);
    const response = await variantsRoute(suite)(await signedRequest("stock", "GET", "/api/suite/variants?linked=1"));
    const text = await response.text();
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    expect(Object.keys(JSON.parse(text))).toEqual(["variants"]);
  });
});

describe("stock.changed (test 9, shop side)", () => {
  const post = async (body: string, env = linkedEnv()) => {
    const { suite, settle } = shopSuite(() => t.db, env, net);
    const response = await shopEventsRoute(suite)(await signedRequest("stock", "POST", "/api/suite/events", body, env));
    await settle();
    return response;
  };

  it("adds the signed difference to the linked variant", async () => {
    const { linkedA, plainA } = await catalogue();
    const sku = await skuOf(linkedA);
    expect((await post(envelope("stock.changed", { sku, delta: 12, reason: "receipt" }))).status).toBe(200);
    expect(await stockOf(t.db, linkedA)).toBe(22);
    expect((await post(envelope("stock.changed", { sku, delta: -5, reason: "adjustment" }))).status).toBe(200);
    expect((await post(envelope("stock.changed", { sku, delta: -1, reason: "count" }))).status).toBe(200);
    expect(await stockOf(t.db, linkedA)).toBe(16);
    expect(await stockOf(t.db, plainA)).toBe(10);
  });

  it("never goes below zero", async () => {
    const { linkedB } = await catalogue();
    const response = await post(envelope("stock.changed", { sku: await skuOf(linkedB), delta: -9, reason: "count" }));
    expect(response.status).toBe(200);
    expect(await stockOf(t.db, linkedB)).toBe(0);
  });

  it("handles the same event once when it is delivered twice", async () => {
    const { linkedA } = await catalogue();
    const body = envelope("stock.changed", { sku: await skuOf(linkedA), delta: 4, reason: "receipt" }, "11111111-2222-4333-8444-555555555555");
    expect(await (await post(body)).json()).toEqual({ ok: true, duplicate: false });
    expect(await (await post(body)).json()).toEqual({ ok: true, duplicate: true });
    expect(await stockOf(t.db, linkedA)).toBe(14);
    expect(await count(t.db, "suite_inbox")).toBe(1);
  });

  it("answers 422 for a SKU the shop does not have, and changes nothing", async () => {
    await catalogue();
    const response = await post(envelope("stock.changed", { sku: "NO-SUCH-SKU", delta: 3, reason: "receipt" }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "rejected" });
    expect((await t.db.get<{ n: number }>("select sum(stock)::int as n from variants"))!.n).toBe(25);
  });

  it("answers 422 for a delta that is not a whole number, or a missing SKU", async () => {
    const { linkedA } = await catalogue();
    const sku = await skuOf(linkedA);
    for (const payload of [{ sku, delta: 1.5 }, { sku, delta: "3" }, { sku }, { delta: 2 }, { sku: "", delta: 2 }, null]) {
      expect((await post(envelope("stock.changed", payload))).status).toBe(422);
    }
    expect(await stockOf(t.db, linkedA)).toBe(10);
  });

  it("a stock change sends nothing back to inventory (no loop)", async () => {
    const { linkedA } = await catalogue();
    net.calls.length = 0;
    await post(envelope("stock.changed", { sku: await skuOf(linkedA), delta: 3, reason: "receipt" }));
    expect(await outbox(t.db)).toHaveLength(0);
    expect(net.calls).toHaveLength(0);
  });

  it("accepts events only from inventory, and nothing without a valid signature", async () => {
    const { linkedA } = await catalogue();
    const { suite } = shopSuite(() => t.db, linkedEnv(), net);
    const sku = await skuOf(linkedA);
    const fromBook = envelope("stock.changed", { sku, delta: 3 }, crypto.randomUUID(), "book");
    expect((await shopEventsRoute(suite)(await signedRequest("book", "POST", "/api/suite/events", fromBook))).status).toBe(401);
    const good = envelope("stock.changed", { sku, delta: 3 });
    const tampered = await signedRequest("stock", "POST", "/api/suite/events", good);
    const forged = new Request(tampered.url, { method: "POST", headers: tampered.headers, body: good.replace('"delta":3', '"delta":300') });
    expect((await shopEventsRoute(suite)(forged)).status).toBe(401);
    expect((await shopEventsRoute(suite)(new Request("https://shop.test/api/suite/events", { method: "POST", body: good }))).status).toBe(401);
    expect(await stockOf(t.db, linkedA)).toBe(10);
  });
});

describe("GET /api/suite/variants?linked=1", () => {
  it("lists linked variants with their stock and the events about them still waiting", async () => {
    const { linkedA, linkedB } = await catalogue();
    const { suite } = shopSuite(() => t.db, linkedEnv(), net);
    await placeOrder(t.db, checkout([{ variantId: linkedA, qty: 2 }]), NOW, rt);
    await placeOrder(t.db, checkout([{ variantId: linkedA, qty: 1 }]), NOW, rt);
    const response = await variantsRoute(suite)(await signedRequest("stock", "GET", "/api/suite/variants?linked=1"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const expected = [
      { sku: await skuOf(linkedA), stock: 7, pending_events: 2 },
      { sku: await skuOf(linkedB), stock: 5, pending_events: 0 },
    ].sort((a, b) => a.sku.localeCompare(b.sku));
    expect(await response.json()).toEqual({ variants: expected });
    expect(await linkedVariants(t.db)).toEqual(expected);
  });

  it("is for inventory only", async () => {
    await catalogue();
    const { suite } = shopSuite(() => t.db, linkedEnv(), net);
    expect((await variantsRoute(suite)(await signedRequest("kpi", "GET", "/api/suite/variants?linked=1"))).status).toBe(401);
    expect((await variantsRoute(suite)(new Request("https://shop.test/api/suite/variants?linked=1"))).status).toBe(401);
  });
});

describe("the admin's stock field for a linked variant", () => {
  it("is read-only on the server: saving the product form cannot change it, but other fields still save", async () => {
    const { linkedA, plainA, productA } = await catalogue();
    const before = (await getAdminProduct(t.db, productA, rt))!;
    expect(before.variants.map((v) => [v.id, v.linked, v.stockUrl])).toEqual([[linkedA, true, "https://stock.test/items/1"], [plainA, false, null]]);
    await saveProduct(t.db, { ...before, variants: before.variants.map((v) => ({ ...v, name: `${v.name}!`, stock: 99, stockWas: v.stock })) }, NOW, rt);
    expect([await stockOf(t.db, linkedA), await stockOf(t.db, plainA)]).toEqual([10, 99]);
    expect((await getAdminProduct(t.db, productA, rt))!.variants.map((v) => v.name)).toEqual(["Small!", "Large!"]);
  });

  it("changing a linked variant's SKU unlinks it", async () => {
    const { linkedA, productA } = await catalogue();
    const before = (await getAdminProduct(t.db, productA, rt))!;
    await saveProduct(t.db, { ...before, variants: before.variants.map((v) => (v.id === linkedA ? { ...v, sku: "RENAMED-1" } : v)) }, NOW, rt);
    expect(await isLinked(linkedA)).toBe(false);
  });

  it("with the link to inventory switched off, every variant is edited as before", async () => {
    const { linkedA, productA } = await catalogue();
    const alone = runtimeOf("shop", aloneEnv(), net);
    const before = (await getAdminProduct(t.db, productA, alone))!;
    expect(before.variants.every((v) => !v.linked)).toBe(true);
    await saveProduct(t.db, { ...before, variants: before.variants.map((v) => ({ ...v, stock: 42, stockWas: v.stock })) }, NOW, alone);
    expect(await stockOf(t.db, linkedA)).toBe(42);
  });
});
