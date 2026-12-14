import { describe, expect, it } from "vitest";
import { run } from "@/lib/db-core";
import {
  checkLedger, discardCount, isLow, lowStockCount, postAdjustment, postCostCorrection, postCount, postReceipt, postUse,
  rebuildFromLedger, recompute, saveCountLine, startCount,
} from "@/lib/stock";
import { at, fixture, OWNER, STAFF } from "./helpers";

const q = (n: number) => Math.round(n * 1000);

describe("1-2. receiving and the weighted average cost", () => {
  it("receive 10 at ₱50 then 10 at ₱100: quantity 20, average ₱75", () => {
    const f = fixture();
    const id = f.addItem();
    postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 50 }] });
    postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 100 }] });
    expect(f.item(id).qty).toBe(20000);
    expect(f.item(id).avg_cost).toBe(75);
  });

  it("receiving into zero stock sets the average to the receipt cost", () => {
    const f = fixture();
    const id = f.addItem();
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(4), unitCost: 12.345 }] });
    expect(f.item(id).avg_cost).toBe(12.345);
    // Use it all up, then receive at another price: the old average must not linger.
    postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: id, qty: q(4) }] });
    expect(f.item(id).qty).toBe(0);
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(1), unitCost: 99 }] });
    expect(f.item(id).avg_cost).toBe(99);
  });

  it("gives the hand-worked weighted average, including decimal quantities", () => {
    const f = fixture();
    const id = f.addItem({ unit: f.kg });
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(2.5), unitCost: 180 }] });
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(1.25), unitCost: 195.5 }] });
    // (2.5 × 180 + 1.25 × 195.5) ÷ 3.75 = 694.375 ÷ 3.75 = 185.1666… -> 185.1667
    expect(f.item(id).qty).toBe(3750);
    expect(f.item(id).avg_cost).toBe(185.1667);
    // (3.75 × 185.1667 + 0.333 × 201) ÷ 4.083 = (694.375125 + 66.933) ÷ 4.083 = 186.4580… -> 186.458
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: 333, unitCost: 201 }] });
    expect(f.item(id).qty).toBe(4083);
    expect(f.item(id).avg_cost).toBe(186.458);
  });

  it("applies two lines for the same item in order, and records the receipt cost and supplier", () => {
    const f = fixture();
    const id = f.addItem();
    const result = postReceipt(f.db, STAFF, {
      supplierId: f.supplierA, refNo: "OR-1001",
      lines: [{ itemId: id, qty: q(10), unitCost: 50 }, { itemId: id, qty: q(10), unitCost: 100 }],
    });
    expect(result.docNo).toMatch(/^RCV-\d{4}-0001$/);
    expect(f.item(id).avg_cost).toBe(75);
    const moves = f.moves(id);
    expect(moves.map((m) => [m.type, m.qty_delta, m.unit_cost, m.supplier_id, m.ref_no, m.actor, m.actor_name, m.doc_no])).toEqual([
      ["receive", 10000, 50, f.supplierA, "OR-1001", "staff", "Sam", result.docNo],
      ["receive", 10000, 100, f.supplierA, "OR-1001", "staff", "Sam", result.docNo],
    ]);
    expect(result.lines.at(-1)?.newQty).toBe(20000);
  });

  it("rejects a zero quantity or a negative cost, and posts nothing", () => {
    const f = fixture();
    const id = f.addItem();
    expect(() => postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(5), unitCost: 10 }, { itemId: id, qty: 0, unitCost: 10 }] })).toThrow(/greater than 0/);
    expect(() => postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(5), unitCost: -1 }] })).toThrow(/cost/i);
    expect(() => postReceipt(f.db, STAFF, { lines: [] })).toThrow();
    expect(f.moves()).toHaveLength(0);
    expect(f.item(id).qty).toBe(0);
  });

  it("numbers documents per prefix and month", () => {
    const f = fixture();
    const id = f.addItem();
    const a = postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(1), unitCost: 1 }] }, { seedAt: at(20) });
    const b = postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(1), unitCost: 1 }] }, { seedAt: at(19) });
    const c = postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(1), unitCost: 1 }] }, { seedAt: at(2) });
    const u = postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: q(1) }] }, { seedAt: at(1) });
    expect([a.docNo, b.docNo, c.docNo, u.docNo]).toEqual(["RCV-2611-0001", "RCV-2611-0002", "RCV-2612-0001", "USE-2612-0001"]);
  });
});

describe("3-6. using", () => {
  it("reduces quantity, leaves the average alone, records the average and the purpose", () => {
    const f = fixture();
    const id = f.addItem();
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(10), unitCost: 50 }, { itemId: id, qty: q(10), unitCost: 100 }] });
    const result = postUse(f.db, STAFF, { purpose: "guest_rooms", refNo: "VW-2611-0004", lines: [{ itemId: id, qty: q(6) }] });
    expect(result.docNo).toMatch(/^USE-/);
    expect(f.item(id).qty).toBe(14000);
    expect(f.item(id).avg_cost).toBe(75);
    const use = f.moves(id).at(-1)!;
    expect([use.type, use.qty_delta, use.unit_cost, use.purpose, use.ref_no, use.actor, use.actor_name]).toEqual(["use", -6000, 75, "guest_rooms", "VW-2611-0004", "staff", "Sam"]);
  });

  it("blocks using 25 of an item with 20 on hand, names the item and both numbers, posts nothing at all", () => {
    const f = fixture();
    const shampoo = f.addItem({ name: "Shampoo Sachet" });
    const soap = f.addItem({ name: "Soap" });
    postReceipt(f.db, OWNER, { lines: [{ itemId: shampoo, qty: q(20), unitCost: 3 }, { itemId: soap, qty: q(50), unitCost: 5 }] });
    const before = f.moves().length;
    expect(() =>
      postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(5) }, { itemId: shampoo, qty: q(25) }] }),
    ).toThrow("Cannot use 25 pc of Shampoo Sachet — only 20 pc on hand.");
    expect(f.moves()).toHaveLength(before);
    expect(f.item(soap).qty).toBe(50000);
    expect(f.item(shampoo).qty).toBe(20000);
  });

  it("checks the same item on two lines against the combined quantity", () => {
    const f = fixture();
    const id = f.addItem({ name: "Tissue Roll" });
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(20), unitCost: 3 }] });
    expect(() => postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: id, qty: q(12) }, { itemId: id, qty: q(13) }] })).toThrow(
      "Cannot use 25 pc of Tissue Roll — only 20 pc on hand.",
    );
    expect(f.item(id).qty).toBe(20000);
    // Exactly the quantity on hand is allowed.
    postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: id, qty: q(12) }, { itemId: id, qty: q(8) }] });
    expect(f.item(id).qty).toBe(0);
  });

  it("rejects a use line for a reusable item, and posts nothing", () => {
    const f = fixture();
    const soap = f.addItem({ name: "Soap" });
    const towel = f.addItem({ name: "Bath Towel", kind: "reusable", category: f.linens });
    postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 5 }, { itemId: towel, qty: q(10), unitCost: 250 }] });
    const before = f.moves().length;
    expect(() => postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(1) }, { itemId: towel, qty: q(1) }] })).toThrow(
      "Bath Towel is a reusable item. Record damage or loss as an adjustment.",
    );
    expect(f.moves()).toHaveLength(before);
    expect(f.item(soap).qty).toBe(10000);
  });

  it("rejects a use with no purpose, or Other with no text", () => {
    const f = fixture();
    const id = f.addItem();
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] });
    const lines = [{ itemId: id, qty: q(1) }];
    expect(() => postUse(f.db, STAFF, { purpose: "", lines })).toThrow(/purpose/i);
    expect(() => postUse(f.db, STAFF, { purpose: "laundry", lines })).toThrow(/purpose/i);
    expect(() => postUse(f.db, STAFF, { purpose: "other", lines })).toThrow(/other/i);
    expect(() => postUse(f.db, STAFF, { purpose: "other", purposeText: "   ", lines })).toThrow(/other/i);
    expect(() => postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: 0 }] })).toThrow(/greater than 0/);
    expect(f.item(id).qty).toBe(10000);
    postUse(f.db, STAFF, { purpose: "other", purposeText: "Staff party", lines });
    expect(f.moves(id).at(-1)).toMatchObject({ purpose: "other", purpose_text: "Staff party" });
  });
});

describe("7-8. physical count", () => {
  it("posts a variance of −3 as one adjust of −3 with the reason 'count variance', for both kinds", () => {
    const f = fixture();
    const soap = f.addItem({ name: "Soap", category: f.linens });
    const towel = f.addItem({ name: "Bath Towel", kind: "reusable", category: f.linens });
    const sheet = f.addItem({ name: "Bed Sheet", kind: "reusable", category: f.linens });
    const blank = f.addItem({ name: "Pillowcase", kind: "reusable", category: f.linens });
    const elsewhere = f.addItem({ name: "Not in scope" });
    postReceipt(f.db, OWNER, {
      lines: [soap, towel, sheet, blank, elsewhere].map((itemId, i) => ({ itemId, qty: q(40), unitCost: 10.5 + i })),
    });
    const session = startCount(f.db, STAFF, { scope: "category", categoryId: f.linens });
    expect(session.docNo).toMatch(/^CNT-\d{4}-0001$/);
    saveCountLine(f.db, session.sessionId, soap, q(37));
    saveCountLine(f.db, session.sessionId, towel, q(37));
    saveCountLine(f.db, session.sessionId, sheet, q(40)); // zero variance
    saveCountLine(f.db, session.sessionId, blank, q(12));
    saveCountLine(f.db, session.sessionId, blank, null); // cleared again: not counted
    const before = f.moves().length;
    const result = postCount(f.db, STAFF, session.sessionId);
    expect(result.docNo).toBe(session.docNo);

    const posted = f.moves().slice(before);
    expect(posted.map((m) => [m.item_id, m.type, m.qty_delta, m.reason, m.doc_no, m.actor_name])).toEqual([
      [soap, "adjust", -3000, "count variance", session.docNo, "Sam"],
      [towel, "adjust", -3000, "count variance", session.docNo, "Sam"],
    ]);
    expect(posted[0].unit_cost).toBe(10.5);
    expect(posted[1].unit_cost).toBe(11.5);
    expect([f.item(soap).qty, f.item(towel).qty, f.item(sheet).qty, f.item(blank).qty, f.item(elsewhere).qty]).toEqual([37000, 37000, 40000, 40000, 40000]);
    expect([f.item(soap).avg_cost, f.item(towel).avg_cost]).toEqual([10.5, 11.5]);
    // Posted sessions are read-only.
    expect(() => saveCountLine(f.db, session.sessionId, soap, q(1))).toThrow(/posted/);
    expect(() => postCount(f.db, STAFF, session.sessionId)).toThrow(/posted/);
  });

  it("applies exactly the variance even when stock moved after the count started, and refuses to go below zero", () => {
    const f = fixture();
    const soap = f.addItem({ name: "Soap" });
    postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 5 }] });
    const session = startCount(f.db, STAFF, { scope: "all" });
    saveCountLine(f.db, session.sessionId, soap, q(7)); // variance −3
    postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: soap, qty: q(8) }] }); // 2 left
    expect(() => postCount(f.db, STAFF, session.sessionId)).toThrow(/Soap/);
    expect(f.item(soap).qty).toBe(2000);
    postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(5), unitCost: 5 }] }); // 7
    postCount(f.db, STAFF, session.sessionId);
    expect(f.item(soap).qty).toBe(4000);
    expect(f.moves(soap).at(-1)?.qty_delta).toBe(-3000);
  });

  it("a positive variance posts a positive adjustment", () => {
    const f = fixture();
    const towel = f.addItem({ name: "Bath Towel", kind: "reusable" });
    postReceipt(f.db, OWNER, { lines: [{ itemId: towel, qty: q(10), unitCost: 250 }] });
    const session = startCount(f.db, OWNER, { scope: "all" });
    saveCountLine(f.db, session.sessionId, towel, q(12));
    postCount(f.db, OWNER, session.sessionId);
    expect(f.item(towel).qty).toBe(12000);
    expect(f.item(towel).avg_cost).toBe(250);
  });

  it("includes inactive items that still have stock, and leaves out inactive items with none", () => {
    const f = fixture();
    const live = f.addItem();
    const retiredWithStock = f.addItem();
    const retiredEmpty = f.addItem({ active: 0 });
    postReceipt(f.db, OWNER, { lines: [{ itemId: retiredWithStock, qty: q(2), unitCost: 1 }] });
    run(f.db, "UPDATE items SET active = 0 WHERE id = ?", retiredWithStock);
    const session = startCount(f.db, STAFF, { scope: "all" });
    const lines = f.db.prepare("SELECT item_id, expected FROM count_lines WHERE session_id = ? ORDER BY item_id").all(session.sessionId);
    expect(lines).toEqual([{ item_id: live, expected: 0 }, { item_id: retiredWithStock, expected: 2000 }]);
    expect(retiredEmpty).toBeGreaterThan(0);
  });

  it("refuses a second session while one is open; a discarded session posts nothing", () => {
    const f = fixture();
    const soap = f.addItem();
    postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 5 }] });
    const first = startCount(f.db, STAFF, { scope: "all" });
    expect(() => startCount(f.db, OWNER, { scope: "category", categoryId: f.linens })).toThrow(/already open/);
    saveCountLine(f.db, first.sessionId, soap, q(4));
    const before = f.moves().length;
    discardCount(f.db, STAFF, first.sessionId);
    expect(f.moves()).toHaveLength(before);
    expect(f.item(soap).qty).toBe(10000);
    expect(() => postCount(f.db, STAFF, first.sessionId)).toThrow(/discarded/);
    expect(() => saveCountLine(f.db, first.sessionId, soap, q(4))).toThrow(/discarded/);
    // A new one can start now.
    expect(startCount(f.db, OWNER, { scope: "all" }).docNo).toMatch(/0002$/);
  });
});

describe("9-10. adjustments and cost corrections", () => {
  it("rejects an adjustment that would take stock below zero", () => {
    const f = fixture();
    const glass = f.addItem({ name: "Drinking Glass", kind: "reusable" });
    postReceipt(f.db, OWNER, { lines: [{ itemId: glass, qty: q(5), unitCost: 35 }] });
    expect(() => postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-6), reason: "damaged" })).toThrow(/Drinking Glass/);
    expect(f.item(glass).qty).toBe(5000);
    expect(f.moves(glass)).toHaveLength(1);
  });

  it("adjusts quantity with a reason and never changes the average cost", () => {
    const f = fixture();
    const glass = f.addItem({ name: "Drinking Glass", kind: "reusable" });
    postReceipt(f.db, OWNER, { lines: [{ itemId: glass, qty: q(5), unitCost: 35 }] });
    const down = postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-2), reason: "damaged", note: "Dropped tray" });
    expect(down.docNo).toMatch(/^ADJ-/);
    postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(1), reason: "other", reasonText: "Returned by caterer" });
    expect(f.item(glass).qty).toBe(4000);
    expect(f.item(glass).avg_cost).toBe(35);
    expect(f.moves(glass).slice(1).map((m) => [m.type, m.qty_delta, m.unit_cost, m.reason])).toEqual([
      ["adjust", -2000, 35, "Damaged"],
      ["adjust", 1000, 35, "Other: Returned by caterer"],
    ]);
    expect(() => postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(1), reason: "" })).toThrow(/reason/i);
    expect(() => postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(1), reason: "other" })).toThrow(/reason/i);
    expect(() => postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: 0, reason: "found" })).toThrow(/zero/i);
  });

  it("a cost correction changes the average cost and not the quantity", () => {
    const f = fixture();
    const id = f.addItem();
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(12), unitCost: 500 }] });
    postCostCorrection(f.db, OWNER, { itemId: id, newCost: 50.12345, reason: "Receipt typed with the wrong price" });
    expect(f.item(id).qty).toBe(12000);
    expect(f.item(id).avg_cost).toBe(50.1235);
    expect(f.moves(id).at(-1)).toMatchObject({ type: "adjust", qty_delta: 0, unit_cost: 50.1235, reason: "Receipt typed with the wrong price" });
    expect(() => postCostCorrection(f.db, OWNER, { itemId: id, newCost: 10, reason: " " })).toThrow(/reason/i);
    expect(() => postCostCorrection(f.db, OWNER, { itemId: id, newCost: -1, reason: "x" })).toThrow(/cost/i);
    // The next receipt averages against the corrected cost.
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(12), unitCost: 60 }] });
    expect(f.item(id).avg_cost).toBe(55.0618); // (12 × 50.1235 + 12 × 60) ÷ 24 = 55.06175 -> 55.0618
  });
});

describe("11. movements are immutable", () => {
  it("the database refuses UPDATE and DELETE on movements", () => {
    const f = fixture();
    const id = f.addItem();
    postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] });
    expect(() => run(f.db, "UPDATE movements SET qty_delta = 1")).toThrow(/immutable/);
    expect(() => run(f.db, "UPDATE movements SET note = 'x' WHERE id = 1")).toThrow(/immutable/);
    expect(() => run(f.db, "DELETE FROM movements")).toThrow(/immutable/);
    expect(() => run(f.db, "DELETE FROM movements WHERE id = 1")).toThrow(/immutable/);
    expect(f.moves()).toHaveLength(1);
    expect(f.moves()[0].qty_delta).toBe(10000);
    // An item with movements cannot be deleted either.
    expect(() => run(f.db, "DELETE FROM items WHERE id = ?", id)).toThrow();
  });
});

describe("12. the cache equals the ledger", () => {
  it("recompute matches after a mixed sequence; a corrupted cache is reported and rebuilt", () => {
    const f = fixture();
    const soap = f.addItem({ name: "Soap" });
    const chlorine = f.addItem({ name: "Chlorine", unit: f.kg });
    const towel = f.addItem({ name: "Bath Towel", kind: "reusable", category: f.linens });
    postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(100), unitCost: 4.75 }, { itemId: chlorine, qty: q(12.5), unitCost: 181.3 }, { itemId: towel, qty: q(40), unitCost: 249.99 }] });
    postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(33) }] });
    postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: chlorine, qty: q(3.275) }] });
    postReceipt(f.db, STAFF, { lines: [{ itemId: soap, qty: q(48), unitCost: 5.1 }, { itemId: chlorine, qty: q(7.125), unitCost: 176.45 }, { itemId: soap, qty: q(7), unitCost: 4.9 }] });
    postAdjustment(f.db, OWNER, { itemId: towel, qtyDelta: q(-2), reason: "lost" });
    postCostCorrection(f.db, OWNER, { itemId: chlorine, newCost: 179.2, reason: "Wrong price typed" });
    postReceipt(f.db, STAFF, { lines: [{ itemId: chlorine, qty: q(2.2), unitCost: 190 }, { itemId: towel, qty: q(6), unitCost: 262.5 }] });
    const session = startCount(f.db, STAFF, { scope: "all" });
    saveCountLine(f.db, session.sessionId, towel, q(41));
    saveCountLine(f.db, session.sessionId, soap, q(125));
    postCount(f.db, STAFF, session.sessionId);
    postUse(f.db, STAFF, { purpose: "other", purposeText: "Spill", lines: [{ itemId: chlorine, qty: q(0.5) }] });

    const replay = recompute(f.db);
    for (const id of [soap, chlorine, towel]) {
      expect(replay.get(id)).toEqual({ qty: f.item(id).qty, avgCost: f.item(id).avg_cost });
    }
    expect(f.item(soap).qty).toBe(125000);
    expect(checkLedger(f.db)).toEqual([]);

    run(f.db, "UPDATE items SET qty = qty + 5000 WHERE id = ?", soap);
    run(f.db, "UPDATE items SET avg_cost = 1 WHERE id = ?", towel);
    const diffs = checkLedger(f.db);
    expect(diffs.map((d) => d.itemId).sort()).toEqual([soap, towel].sort());
    expect(diffs.find((d) => d.itemId === soap)).toMatchObject({ cachedQty: 130000, ledgerQty: 125000 });
    expect(() => rebuildFromLedger(f.db, STAFF)).toThrow(/owner/i);
    expect(rebuildFromLedger(f.db, OWNER)).toBe(2);
    expect(checkLedger(f.db)).toEqual([]);
    expect(f.item(soap).qty).toBe(125000);
  });
});

describe("13. double submit", () => {
  it("the same form key posts once and returns the first result", () => {
    const f = fixture();
    const id = f.addItem();
    const input = { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] };
    const first = postReceipt(f.db, STAFF, input, { formKey: "key-1" });
    const second = postReceipt(f.db, STAFF, input, { formKey: "key-1" });
    expect(second.docNo).toBe(first.docNo);
    expect(second.duplicate).toBe(true);
    expect(second.lines).toEqual(first.lines);
    expect(f.moves()).toHaveLength(1);
    expect(f.item(id).qty).toBe(10000);
    const use = { purpose: "pool", lines: [{ itemId: id, qty: q(4) }] };
    const u1 = postUse(f.db, STAFF, use, { formKey: "key-2" });
    const u2 = postUse(f.db, STAFF, use, { formKey: "key-2" });
    expect(u2.docNo).toBe(u1.docNo);
    expect(f.item(id).qty).toBe(6000);
    postAdjustment(f.db, OWNER, { itemId: id, qtyDelta: q(-1), reason: "lost" }, { formKey: "key-3" });
    postAdjustment(f.db, OWNER, { itemId: id, qtyDelta: q(-1), reason: "lost" }, { formKey: "key-3" });
    expect(f.item(id).qty).toBe(5000);
    // A different key posts again.
    postUse(f.db, STAFF, use, { formKey: "key-4" });
    expect(f.item(id).qty).toBe(1000);
    // A failed posting does not burn its key.
    expect(() => postUse(f.db, STAFF, use, { formKey: "key-5" })).toThrow(/Cannot use/);
    postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: q(1) }] }, { formKey: "key-5" });
    expect(f.item(id).qty).toBe(0);
  });
});

describe("14. low stock", () => {
  it("at the minimum is low; one thousandth above is not; inactive is never low", () => {
    expect(isLow({ qty: 5000, min_on_hand: 5000, active: 1 })).toBe(true);
    expect(isLow({ qty: 5001, min_on_hand: 5000, active: 1 })).toBe(false);
    expect(isLow({ qty: 0, min_on_hand: 0, active: 1 })).toBe(true);
    expect(isLow({ qty: 0, min_on_hand: 5000, active: 0 })).toBe(false);

    const f = fixture();
    const atMin = f.addItem({ min: 5000 });
    const above = f.addItem({ min: 5000 });
    const inactive = f.addItem({ min: 5000, active: 0 });
    postReceipt(f.db, OWNER, { lines: [{ itemId: atMin, qty: 5000, unitCost: 1 }, { itemId: above, qty: 5001, unitCost: 1 }] });
    expect(lowStockCount(f.db)).toBe(1);
    expect(inactive).toBeGreaterThan(0);
  });
});
