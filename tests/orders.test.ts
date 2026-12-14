import { describe, expect, it } from "vitest";
import { allowedActions, applyOrderAction, getOrderByCode, placeOrder, saveAdminNotes, type OrderAction } from "@/lib/orders";
import type { OrderStatus } from "@/lib/types";
import { addProduct, checkout, count, stockOf, testDb } from "./helpers";

const t = testDb();

async function place(items: { variantId: number; qty: number }[], over: Record<string, unknown> = {}, now?: Date) {
  const result = await placeOrder(t.db, checkout(items, over), now);
  if (!result.ok) throw new Error(`expected the order to be placed: ${result.message}`);
  return result;
}
const statusOf = async (id: number) => (await t.db.get<{ status: OrderStatus }>("select status from orders where id = $1", [id]))!.status;

describe("placing an order (spec 4.1)", () => {
  it("1. reduces each variant's stock by the quantity bought", async () => {
    const a = await addProduct(t.db, { variants: [{ stock: 10 }, { name: "Large", stock: 7 }] });
    const b = await addProduct(t.db, { variants: [{ stock: 3 }] });
    await place([
      { variantId: a.variantIds[0], qty: 2 },
      { variantId: a.variantIds[1], qty: 1 },
      { variantId: b.variantIds[0], qty: 3 },
    ]);
    expect(await stockOf(t.db, a.variantIds[0])).toBe(8);
    expect(await stockOf(t.db, a.variantIds[1])).toBe(6);
    expect(await stockOf(t.db, b.variantIds[0])).toBe(0);
    expect(await count(t.db, "order_items")).toBe(3);
  });

  it("2. rejects an order for more than the stock and changes nothing, including the other lines", async () => {
    const a = await addProduct(t.db, { name: "Honey", variants: [{ stock: 10 }] });
    const b = await addProduct(t.db, { name: "Salt", variants: [{ name: "Jar", stock: 2 }] });
    const result = await placeOrder(t.db, checkout([{ variantId: a.variantIds[0], qty: 4 }, { variantId: b.variantIds[0], qty: 3 }]));
    expect(result.ok).toBe(false);
    if (result.ok || result.reason !== "stock") throw new Error("expected a stock rejection");
    expect(result.shortages).toEqual([{ variantId: b.variantIds[0], productName: "Salt", variantName: "Jar", requested: 3, available: 2 }]);
    expect(await stockOf(t.db, a.variantIds[0])).toBe(10);
    expect(await stockOf(t.db, b.variantIds[0])).toBe(2);
    expect(await count(t.db, "orders")).toBe(0);
    expect(await count(t.db, "order_items")).toBe(0);
  });

  it("3. two orders for the last unit: the first succeeds, the second is rejected", async () => {
    const a = await addProduct(t.db, { variants: [{ stock: 1 }] });
    const first = await placeOrder(t.db, checkout([{ variantId: a.variantIds[0], qty: 1 }]));
    const second = await placeOrder(t.db, checkout([{ variantId: a.variantIds[0], qty: 1 }]));
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    if (!second.ok && second.reason === "stock") expect(second.shortages[0].available).toBe(0);
    expect(await stockOf(t.db, a.variantIds[0])).toBe(0);
    expect(await count(t.db, "orders")).toBe(1);
  });

  it("3b. two orders for the last unit sent at the same moment: exactly one order", async () => {
    const a = await addProduct(t.db, { variants: [{ stock: 1 }] });
    const results = await Promise.all([
      placeOrder(t.db, checkout([{ variantId: a.variantIds[0], qty: 1 }])),
      placeOrder(t.db, checkout([{ variantId: a.variantIds[0], qty: 1 }])),
      placeOrder(t.db, checkout([{ variantId: a.variantIds[0], qty: 1 }])),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await stockOf(t.db, a.variantIds[0])).toBe(0);
    expect(await count(t.db, "orders")).toBe(1);
  });

  it("rejects inactive or missing variants and products", async () => {
    const off = await addProduct(t.db, { active: false });
    const half = await addProduct(t.db, { variants: [{ stock: 5, active: false }] });
    for (const variantId of [off.variantIds[0], half.variantIds[0], 99999]) {
      const result = await placeOrder(t.db, checkout([{ variantId, qty: 1 }]));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("unavailable");
    }
    expect(await count(t.db, "orders")).toBe(0);
    expect(await stockOf(t.db, half.variantIds[0])).toBe(5);
  });

  it("adds up the same variant sent on two lines", async () => {
    const a = await addProduct(t.db, { variants: [{ stock: 5 }] });
    const result = await placeOrder(t.db, checkout([{ variantId: a.variantIds[0], qty: 3 }, { variantId: a.variantIds[0], qty: 3 }]));
    expect(result.ok).toBe(false);
    expect(await stockOf(t.db, a.variantIds[0])).toBe(5);
  });
});

describe("totals (spec 4.3)", () => {
  it("4. ₱1,499 pays the region fee, ₱1,500 ships free, and the group is stored", async () => {
    const p1499 = await addProduct(t.db, { price: 1499 });
    const p750 = await addProduct(t.db, { price: 750 });
    const below = await place([{ variantId: p1499.variantIds[0], qty: 1 }], { province: "cebu", city: "Cebu City" });
    const exact = await place([{ variantId: p750.variantIds[0], qty: 2 }], { province: "laguna", city: "Calamba City" });
    const a = (await getOrderByCode(t.db, below.code))!;
    const b = (await getOrderByCode(t.db, exact.code))!;
    expect([a.subtotal, a.shipping_fee, a.total, a.region_group]).toEqual([1499, 200, 1699, "vismin"]);
    expect([b.subtotal, b.shipping_fee, b.total, b.region_group]).toEqual([1500, 0, 1500, "luzon"]);
    expect(a.province).toBe("Cebu");
  });

  it("4b. the worked example: 3 × ₱450 to Metro Manila is ₱1,450", async () => {
    const p = await addProduct(t.db, { price: 450 });
    const placed = await place([{ variantId: p.variantIds[0], qty: 3 }]);
    const order = (await getOrderByCode(t.db, placed.code))!;
    expect([order.subtotal, order.shipping_fee, order.total]).toEqual([1350, 100, 1450]);
  });

  it("5. computes totals from database prices even when the request claims other prices", async () => {
    const p = await addProduct(t.db, { name: "Real name", price: 450 });
    const tampered = checkout([{ variantId: p.variantIds[0], qty: 2, price: 1, name: "Free stuff" } as never], {
      subtotal: 2,
      shippingFee: 0,
      shipping_fee: 0,
      total: 2,
      regionGroup: "ncr",
      status: "delivered",
    });
    const result = await placeOrder(t.db, tampered);
    if (!result.ok) throw new Error(result.message);
    const order = (await getOrderByCode(t.db, result.code))!;
    expect([order.subtotal, order.shipping_fee, order.total, order.status]).toEqual([900, 100, 1000, "new"]);
    expect(order.items[0]).toMatchObject({ name_snapshot: "Real name", price_snapshot: 450, qty: 2 });
  });

  it("6. snapshots: renaming and repricing a product later leaves the order unchanged", async () => {
    const p = await addProduct(t.db, { name: "Wild Honey", price: 450, variants: [{ name: "250 g", stock: 9 }] });
    const placed = await place([{ variantId: p.variantIds[0], qty: 2 }]);
    await t.db.run("update products set name = 'Renamed', price = 999 where id = $1", [p.id]);
    await t.db.run("update variants set name = 'Other size' where id = $1", [p.variantIds[0]]);
    const order = (await getOrderByCode(t.db, placed.code))!;
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({ name_snapshot: "Wild Honey", variant_snapshot: "250 g", price_snapshot: 450, qty: 2 });
    expect([order.subtotal, order.total]).toEqual([900, 1000]);
  });
});

describe("cancelling (spec 4.5)", () => {
  it("7. returns stock once; cancelling again is rejected and does not restock", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 10 }, { name: "Large", stock: 4 }] });
    const placed = await place([{ variantId: p.variantIds[0], qty: 3 }, { variantId: p.variantIds[1], qty: 4 }]);
    expect(await stockOf(t.db, p.variantIds[0])).toBe(7);
    await applyOrderAction(t.db, placed.orderId, "cancel");
    expect(await stockOf(t.db, p.variantIds[0])).toBe(10);
    expect(await stockOf(t.db, p.variantIds[1])).toBe(4);
    const order = (await getOrderByCode(t.db, placed.code))!;
    expect(order.status).toBe("cancelled");
    expect(order.restocked_at).toBeTruthy();
    await expect(applyOrderAction(t.db, placed.orderId, "cancel")).rejects.toThrow();
    expect(await stockOf(t.db, p.variantIds[0])).toBe(10);
    expect(await stockOf(t.db, p.variantIds[1])).toBe(4);
  });

  it("7b. cancelling a delivered order is rejected and does not restock", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 10 }] });
    const placed = await place([{ variantId: p.variantIds[0], qty: 3 }]);
    for (const action of ["confirm", "ship", "deliver"] as const) await applyOrderAction(t.db, placed.orderId, action);
    await expect(applyOrderAction(t.db, placed.orderId, "cancel")).rejects.toThrow(/delivered/i);
    expect(await statusOf(placed.orderId)).toBe("delivered");
    expect(await stockOf(t.db, p.variantIds[0])).toBe(7);
  });

  it("7c. never restocks twice even if restocked_at is already set", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 10 }] });
    const placed = await place([{ variantId: p.variantIds[0], qty: 3 }]);
    await t.db.run("update orders set restocked_at = $1 where id = $2", [new Date().toISOString(), placed.orderId]);
    await applyOrderAction(t.db, placed.orderId, "cancel");
    expect(await statusOf(placed.orderId)).toBe("cancelled");
    expect(await stockOf(t.db, p.variantIds[0])).toBe(7);
  });

  it("can be cancelled while confirmed or shipped", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 10 }] });
    const one = await place([{ variantId: p.variantIds[0], qty: 1 }]);
    const two = await place([{ variantId: p.variantIds[0], qty: 2 }]);
    await applyOrderAction(t.db, one.orderId, "confirm");
    await applyOrderAction(t.db, one.orderId, "cancel");
    await applyOrderAction(t.db, two.orderId, "confirm");
    await applyOrderAction(t.db, two.orderId, "ship");
    await applyOrderAction(t.db, two.orderId, "cancel");
    expect(await stockOf(t.db, p.variantIds[0])).toBe(10);
  });
});

describe("status flow (spec 4.4)", () => {
  const ALL: OrderStatus[] = ["new", "confirmed", "shipped", "delivered", "cancelled"];
  const ACTIONS: OrderAction[] = ["confirm", "ship", "deliver", "cancel"];
  const TABLE: Record<OrderAction, { from: OrderStatus[]; to: OrderStatus }> = {
    confirm: { from: ["new"], to: "confirmed" },
    ship: { from: ["confirmed"], to: "shipped" },
    deliver: { from: ["shipped"], to: "delivered" },
    cancel: { from: ["new", "confirmed", "shipped"], to: "cancelled" },
  };

  it("8. allows every row of the table and rejects every other change", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 1000 }] });
    for (const from of ALL) {
      for (const action of ACTIONS) {
        const placed = await place([{ variantId: p.variantIds[0], qty: 1 }]);
        // Put the order in the starting status directly; the action under test goes through the rules.
        await t.db.run("update orders set status = $1 where id = $2", [from, placed.orderId]);
        const allowed = TABLE[action].from.includes(from);
        if (allowed) {
          await applyOrderAction(t.db, placed.orderId, action);
          expect(await statusOf(placed.orderId), `${from} + ${action}`).toBe(TABLE[action].to);
        } else {
          await expect(applyOrderAction(t.db, placed.orderId, action), `${from} + ${action}`).rejects.toThrow();
          expect(await statusOf(placed.orderId), `${from} + ${action}`).toBe(from);
        }
      }
    }
  });

  it("offers only the allowed buttons, and none once delivered or cancelled", () => {
    expect(allowedActions("new")).toEqual(["confirm", "cancel"]);
    expect(allowedActions("confirmed")).toEqual(["ship", "cancel"]);
    expect(allowedActions("shipped")).toEqual(["deliver", "cancel"]);
    expect(allowedActions("delivered")).toEqual([]);
    expect(allowedActions("cancelled")).toEqual([]);
  });

  it("rejects unknown actions and unknown orders", async () => {
    const p = await addProduct(t.db);
    const placed = await place([{ variantId: p.variantIds[0], qty: 1 }]);
    await expect(applyOrderAction(t.db, placed.orderId, "delivered" as never)).rejects.toThrow();
    await expect(applyOrderAction(t.db, 424242, "confirm")).rejects.toThrow();
  });

  it("saves internal notes without changing the status", async () => {
    const p = await addProduct(t.db);
    const placed = await place([{ variantId: p.variantIds[0], qty: 1 }]);
    await saveAdminNotes(t.db, placed.orderId, "Called, no answer.");
    const order = (await getOrderByCode(t.db, placed.code))!;
    expect([order.admin_notes, order.status]).toEqual(["Called, no answer.", "new"]);
  });
});

describe("payment (spec 4.7)", () => {
  it("9. GCash orders require a reference; cash on delivery stores none", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 50 }] });
    const item = [{ variantId: p.variantIds[0], qty: 1 }];
    const missing = await placeOrder(t.db, checkout(item, { paymentMethod: "gcash", gcashRef: "" }));
    expect(missing.ok).toBe(false);
    if (!missing.ok && missing.reason === "invalid") expect(missing.fieldErrors.gcashRef).toBeTruthy();
    for (const bad of ["1234567", "123456789012345678901", "1234 5678 90", "ref#12345"]) {
      expect((await placeOrder(t.db, checkout(item, { paymentMethod: "gcash", gcashRef: bad }))).ok, bad).toBe(false);
    }
    const paid = await place(item, { paymentMethod: "gcash", gcashRef: "7012345678901" });
    expect((await getOrderByCode(t.db, paid.code))!.gcash_ref).toBe("7012345678901");

    const cod = await place(item, { paymentMethod: "cod", gcashRef: "" });
    expect((await getOrderByCode(t.db, cod.code))!.gcash_ref).toBeNull();
    const codWithRef = await placeOrder(t.db, checkout(item, { paymentMethod: "cod", gcashRef: "7012345678901" }));
    expect(codWithRef.ok).toBe(false);
    expect((await placeOrder(t.db, checkout(item, { paymentMethod: "card" }))).ok).toBe(false);
    expect(await stockOf(t.db, p.variantIds[0])).toBe(48);
  });
});

describe("checkout validation (spec 4.7)", () => {
  it("accepts both mobile formats and stores one", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 50 }] });
    const item = [{ variantId: p.variantIds[0], qty: 1 }];
    const a = await place(item, { mobile: "09171234567" });
    const b = await place(item, { mobile: "+63 917 123 4567" });
    expect((await getOrderByCode(t.db, a.code))!.mobile).toBe("09171234567");
    expect((await getOrderByCode(t.db, b.code))!.mobile).toBe("09171234567");
    for (const mobile of ["0917123456", "091712345678", "639171234567", "08171234567", "landline"]) {
      expect((await placeOrder(t.db, checkout(item, { mobile }))).ok, mobile).toBe(false);
    }
  });

  it("requires a name, a street address and a real province and city pair", async () => {
    const p = await addProduct(t.db);
    const item = [{ variantId: p.variantIds[0], qty: 1 }];
    const bad: Record<string, unknown>[] = [
      { name: "  " },
      { address: "" },
      { province: "atlantis" },
      { province: "cebu", city: "Quezon City" },
      { province: "metro-manila", city: "" },
    ];
    for (const over of bad) expect((await placeOrder(t.db, checkout(item, over))).ok, JSON.stringify(over)).toBe(false);
    expect(await count(t.db, "orders")).toBe(0);
  });

  it("requires at least one line and whole quantities from 1 to 20", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 100 }] });
    const v = p.variantIds[0];
    expect((await placeOrder(t.db, checkout([]))).ok).toBe(false);
    for (const qty of [0, -1, 21, 1.5, "2"]) {
      expect((await placeOrder(t.db, checkout([{ variantId: v, qty: qty as number }]))).ok, String(qty)).toBe(false);
    }
    expect((await placeOrder(t.db, checkout([{ variantId: v, qty: 20 }]))).ok).toBe(true);
    expect(await stockOf(t.db, v)).toBe(80);
  });
});

describe("idempotency and order codes", () => {
  it("10. the same idempotency key submitted twice creates one order", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 10 }] });
    const input = checkout([{ variantId: p.variantIds[0], qty: 2 }]);
    const first = await placeOrder(t.db, input);
    const second = await placeOrder(t.db, input);
    if (!first.ok || !second.ok) throw new Error("both submits should answer with the order");
    expect(second.code).toBe(first.code);
    expect(second.duplicate).toBe(true);
    expect(await count(t.db, "orders")).toBe(1);
    expect(await stockOf(t.db, p.variantIds[0])).toBe(8);
  });

  it("10b. a double submit at the same moment creates one order", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 10 }] });
    const input = checkout([{ variantId: p.variantIds[0], qty: 2 }]);
    const [a, b] = await Promise.all([placeOrder(t.db, input), placeOrder(t.db, input)]);
    expect(a.ok && b.ok && a.code === b.code).toBe(true);
    expect(await count(t.db, "orders")).toBe(1);
    expect(await stockOf(t.db, p.variantIds[0])).toBe(8);
  });

  it("11. order codes are BL-YYMM-#### with a sequence that restarts each Manila month", async () => {
    const p = await addProduct(t.db, { variants: [{ stock: 100 }] });
    const item = [{ variantId: p.variantIds[0], qty: 1 }];
    const december = new Date("2026-12-14T03:00:00Z");
    const a = await place(item, {}, december);
    const b = await place(item, {}, december);
    expect(a.code).toBe("BL-2612-0001");
    expect(b.code).toBe("BL-2612-0002");
    // 31 Dec 2026 15:59 UTC is still December in Manila; one minute later it is January 2027 there.
    const c = await place(item, {}, new Date("2026-12-31T15:59:00Z"));
    const d = await place(item, {}, new Date("2026-12-31T16:00:00Z"));
    const e = await place(item, {}, new Date("2027-01-02T00:00:00Z"));
    expect([c.code, d.code, e.code]).toEqual(["BL-2612-0003", "BL-2701-0001", "BL-2701-0002"]);
    for (const code of [a.code, d.code]) expect(code).toMatch(/^BL-\d{4}-\d{4}$/);
    // A cancelled order keeps its number.
    await applyOrderAction(t.db, e.orderId, "cancel");
    expect((await place(item, {}, new Date("2027-01-03T00:00:00Z"))).code).toBe("BL-2701-0003");
  });
});
