import { describe, expect, it } from "vitest";
import {
  checkLedger, discardCount, isLow, lowStockCount, postAdjustment, postCostCorrection, postCount, postReceipt, postUse,
  rebuildFromLedger, recompute, saveCountLine, startCount,
} from "@/lib/stock";
import { at, fixture, OWNER, STAFF } from "./helpers";

const q = (n: number) => Math.round(n * 1000);

describe("1-2. receiving and the weighted average cost", async () => {
  it("receive 10 at ₱50 then 10 at ₱100: quantity 20, average ₱75", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 50 }] });
    await postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 100 }] });
    expect((await f.item(id)).qty).toBe(20000);
    expect((await f.item(id)).avg_cost).toBe(75);
  });

  it("receiving into zero stock sets the average to the receipt cost", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(4), unitCost: 12.345 }] });
    expect((await f.item(id)).avg_cost).toBe(12.345);
    // Use it all up, then receive at another price: the old average must not linger.
    await postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: id, qty: q(4) }] });
    expect((await f.item(id)).qty).toBe(0);
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(1), unitCost: 99 }] });
    expect((await f.item(id)).avg_cost).toBe(99);
  });

  it("gives the hand-worked weighted average, including decimal quantities", async () => {
    const f = await fixture();
    const id = await f.addItem({ unit: f.kg });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(2.5), unitCost: 180 }] });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(1.25), unitCost: 195.5 }] });
    // (2.5 × 180 + 1.25 × 195.5) ÷ 3.75 = 694.375 ÷ 3.75 = 185.1666… -> 185.1667
    expect((await f.item(id)).qty).toBe(3750);
    expect((await f.item(id)).avg_cost).toBe(185.1667);
    // (3.75 × 185.1667 + 0.333 × 201) ÷ 4.083 = (694.375125 + 66.933) ÷ 4.083 = 186.4580… -> 186.458
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: 333, unitCost: 201 }] });
    expect((await f.item(id)).qty).toBe(4083);
    expect((await f.item(id)).avg_cost).toBe(186.458);
  });

  it("applies two lines for the same item in order, and records the receipt cost and supplier", async () => {
    const f = await fixture();
    const id = await f.addItem();
    const result = await postReceipt(f.db, STAFF, {
      supplierId: f.supplierA, refNo: "OR-1001",
      lines: [{ itemId: id, qty: q(10), unitCost: 50 }, { itemId: id, qty: q(10), unitCost: 100 }],
    });
    expect(result.docNo).toMatch(/^RCV-\d{4}-0001$/);
    expect((await f.item(id)).avg_cost).toBe(75);
    const moves = (await f.moves(id));
    expect(moves.map((m) => [m.type, m.qty_delta, m.unit_cost, m.supplier_id, m.ref_no, m.actor, m.actor_name, m.doc_no])).toEqual([
      ["receive", 10000, 50, f.supplierA, "OR-1001", "staff", "Sam", result.docNo],
      ["receive", 10000, 100, f.supplierA, "OR-1001", "staff", "Sam", result.docNo],
    ]);
    expect(result.lines.at(-1)?.newQty).toBe(20000);
  });

  it("rejects a zero quantity or a negative cost, and posts nothing", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await expect(postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(5), unitCost: 10 }, { itemId: id, qty: 0, unitCost: 10 }] })).rejects.toThrow(/greater than 0/);
    await expect(postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(5), unitCost: -1 }] })).rejects.toThrow(/cost/i);
    await expect(postReceipt(f.db, STAFF, { lines: [] })).rejects.toThrow();
    expect((await f.moves())).toHaveLength(0);
    expect((await f.item(id)).qty).toBe(0);
  });

  it("numbers documents per prefix and month", async () => {
    const f = await fixture();
    const id = await f.addItem();
    const a = await postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(1), unitCost: 1 }] }, { seedAt: at(20) });
    const b = await postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(1), unitCost: 1 }] }, { seedAt: at(19) });
    const c = await postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(1), unitCost: 1 }] }, { seedAt: at(2) });
    const u = await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: q(1) }] }, { seedAt: at(1) });
    expect([a.docNo, b.docNo, c.docNo, u.docNo]).toEqual(["RCV-2611-0001", "RCV-2611-0002", "RCV-2612-0001", "USE-2612-0001"]);
  });
});

describe("3-6. using", async () => {
  it("reduces quantity, leaves the average alone, records the average and the purpose", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(10), unitCost: 50 }, { itemId: id, qty: q(10), unitCost: 100 }] });
    const result = await postUse(f.db, STAFF, { purpose: "guest_rooms", refNo: "VW-2611-0004", lines: [{ itemId: id, qty: q(6) }] });
    expect(result.docNo).toMatch(/^USE-/);
    expect((await f.item(id)).qty).toBe(14000);
    expect((await f.item(id)).avg_cost).toBe(75);
    const use = (await f.moves(id)).at(-1)!;
    expect([use.type, use.qty_delta, use.unit_cost, use.purpose, use.ref_no, use.actor, use.actor_name]).toEqual(["use", -6000, 75, "guest_rooms", "VW-2611-0004", "staff", "Sam"]);
  });

  it("blocks using 25 of an item with 20 on hand, names the item and both numbers, posts nothing at all", async () => {
    const f = await fixture();
    const shampoo = await f.addItem({ name: "Shampoo Sachet" });
    const soap = await f.addItem({ name: "Soap" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: shampoo, qty: q(20), unitCost: 3 }, { itemId: soap, qty: q(50), unitCost: 5 }] });
    const before = (await f.moves()).length;
    await expect(postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(5) }, { itemId: shampoo, qty: q(25) }] }),
    ).rejects.toThrow("Cannot use 25 pc of Shampoo Sachet — only 20 pc on hand.");
    expect((await f.moves())).toHaveLength(before);
    expect((await f.item(soap)).qty).toBe(50000);
    expect((await f.item(shampoo)).qty).toBe(20000);
  });

  it("checks the same item on two lines against the combined quantity", async () => {
    const f = await fixture();
    const id = await f.addItem({ name: "Tissue Roll" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(20), unitCost: 3 }] });
    await expect(postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: id, qty: q(12) }, { itemId: id, qty: q(13) }] })).rejects.toThrow(
      "Cannot use 25 pc of Tissue Roll — only 20 pc on hand.",
    );
    expect((await f.item(id)).qty).toBe(20000);
    // Exactly the quantity on hand is allowed.
    await postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: id, qty: q(12) }, { itemId: id, qty: q(8) }] });
    expect((await f.item(id)).qty).toBe(0);
  });

  it("rejects a use line for a reusable item, and posts nothing", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "Soap" });
    const towel = await f.addItem({ name: "Bath Towel", kind: "reusable", category: f.linens });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 5 }, { itemId: towel, qty: q(10), unitCost: 250 }] });
    const before = (await f.moves()).length;
    await expect(postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(1) }, { itemId: towel, qty: q(1) }] })).rejects.toThrow(
      "Bath Towel is a reusable item. Record damage or loss as an adjustment.",
    );
    expect((await f.moves())).toHaveLength(before);
    expect((await f.item(soap)).qty).toBe(10000);
  });

  it("rejects a use with no purpose, or Other with no text", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] });
    const lines = [{ itemId: id, qty: q(1) }];
    await expect(postUse(f.db, STAFF, { purpose: "", lines })).rejects.toThrow(/purpose/i);
    await expect(postUse(f.db, STAFF, { purpose: "laundry", lines })).rejects.toThrow(/purpose/i);
    await expect(postUse(f.db, STAFF, { purpose: "other", lines })).rejects.toThrow(/other/i);
    await expect(postUse(f.db, STAFF, { purpose: "other", purposeText: "   ", lines })).rejects.toThrow(/other/i);
    await expect(postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: 0 }] })).rejects.toThrow(/greater than 0/);
    expect((await f.item(id)).qty).toBe(10000);
    await postUse(f.db, STAFF, { purpose: "other", purposeText: "Staff party", lines });
    expect((await f.moves(id)).at(-1)).toMatchObject({ purpose: "other", purpose_text: "Staff party" });
  });
});

describe("7-8. physical count", async () => {
  it("posts a variance of −3 as one adjust of −3 with the reason 'count variance', for both kinds", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "Soap", category: f.linens });
    const towel = await f.addItem({ name: "Bath Towel", kind: "reusable", category: f.linens });
    const sheet = await f.addItem({ name: "Bed Sheet", kind: "reusable", category: f.linens });
    const blank = await f.addItem({ name: "Pillowcase", kind: "reusable", category: f.linens });
    const elsewhere = await f.addItem({ name: "Not in scope" });
    await postReceipt(f.db, OWNER, {
      lines: [soap, towel, sheet, blank, elsewhere].map((itemId, i) => ({ itemId, qty: q(40), unitCost: 10.5 + i })),
    });
    const session = await startCount(f.db, STAFF, { scope: "category", categoryId: f.linens });
    expect(session.docNo).toMatch(/^CNT-\d{4}-0001$/);
    await saveCountLine(f.db, session.sessionId, soap, q(37));
    await saveCountLine(f.db, session.sessionId, towel, q(37));
    await saveCountLine(f.db, session.sessionId, sheet, q(40)); // zero variance
    await saveCountLine(f.db, session.sessionId, blank, q(12));
    await saveCountLine(f.db, session.sessionId, blank, null); // cleared again: not counted
    const before = (await f.moves()).length;
    const result = await postCount(f.db, STAFF, session.sessionId);
    expect(result.docNo).toBe(session.docNo);

    const posted = (await f.moves()).slice(before);
    expect(posted.map((m) => [m.item_id, m.type, m.qty_delta, m.reason, m.doc_no, m.actor_name])).toEqual([
      [soap, "adjust", -3000, "count variance", session.docNo, "Sam"],
      [towel, "adjust", -3000, "count variance", session.docNo, "Sam"],
    ]);
    expect(posted[0].unit_cost).toBe(10.5);
    expect(posted[1].unit_cost).toBe(11.5);
    expect([(await f.item(soap)).qty, (await f.item(towel)).qty, (await f.item(sheet)).qty, (await f.item(blank)).qty, (await f.item(elsewhere)).qty]).toEqual([37000, 37000, 40000, 40000, 40000]);
    expect([(await f.item(soap)).avg_cost, (await f.item(towel)).avg_cost]).toEqual([10.5, 11.5]);
    // Posted sessions are read-only.
    await expect(saveCountLine(f.db, session.sessionId, soap, q(1))).rejects.toThrow(/posted/);
    await expect(postCount(f.db, STAFF, session.sessionId)).rejects.toThrow(/posted/);
  });

  it("applies exactly the variance even when stock moved after the count started, and refuses to go below zero", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "Soap" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 5 }] });
    const session = await startCount(f.db, STAFF, { scope: "all" });
    await saveCountLine(f.db, session.sessionId, soap, q(7)); // variance −3
    await postUse(f.db, STAFF, { purpose: "cleaning", lines: [{ itemId: soap, qty: q(8) }] }); // 2 left
    await expect(postCount(f.db, STAFF, session.sessionId)).rejects.toThrow(/Soap/);
    expect((await f.item(soap)).qty).toBe(2000);
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(5), unitCost: 5 }] }); // 7
    await postCount(f.db, STAFF, session.sessionId);
    expect((await f.item(soap)).qty).toBe(4000);
    expect((await f.moves(soap)).at(-1)?.qty_delta).toBe(-3000);
  });

  it("a positive variance posts a positive adjustment", async () => {
    const f = await fixture();
    const towel = await f.addItem({ name: "Bath Towel", kind: "reusable" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: towel, qty: q(10), unitCost: 250 }] });
    const session = await startCount(f.db, OWNER, { scope: "all" });
    await saveCountLine(f.db, session.sessionId, towel, q(12));
    await postCount(f.db, OWNER, session.sessionId);
    expect((await f.item(towel)).qty).toBe(12000);
    expect((await f.item(towel)).avg_cost).toBe(250);
  });

  it("includes inactive items that still have stock, and leaves out inactive items with none", async () => {
    const f = await fixture();
    const live = await f.addItem();
    const retiredWithStock = await f.addItem();
    const retiredEmpty = await f.addItem({ active: false });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: retiredWithStock, qty: q(2), unitCost: 1 }] });
    await f.db.run("update items set active = false where id = $1", [retiredWithStock]);
    const session = await startCount(f.db, STAFF, { scope: "all" });
    const lines = await f.db.all("select item_id, expected from count_lines where session_id = $1 order by item_id", [session.sessionId]);
    expect(lines).toEqual([{ item_id: live, expected: 0 }, { item_id: retiredWithStock, expected: 2000 }]);
    expect(retiredEmpty).toBeGreaterThan(0);
  });

  it("refuses a second session while one is open; a discarded session posts nothing", async () => {
    const f = await fixture();
    const soap = await f.addItem();
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 5 }] });
    const first = await startCount(f.db, STAFF, { scope: "all" });
    await expect(startCount(f.db, OWNER, { scope: "category", categoryId: f.linens })).rejects.toThrow(/already open/);
    await saveCountLine(f.db, first.sessionId, soap, q(4));
    const before = (await f.moves()).length;
    await discardCount(f.db, STAFF, first.sessionId);
    expect((await f.moves())).toHaveLength(before);
    expect((await f.item(soap)).qty).toBe(10000);
    await expect(postCount(f.db, STAFF, first.sessionId)).rejects.toThrow(/discarded/);
    await expect(saveCountLine(f.db, first.sessionId, soap, q(4))).rejects.toThrow(/discarded/);
    // A new one can start now.
    expect(await startCount(f.db, OWNER, { scope: "all" }).docNo).toMatch(/0002$/);
  });
});

describe("9-10. adjustments and cost corrections", async () => {
  it("rejects an adjustment that would take stock below zero", async () => {
    const f = await fixture();
    const glass = await f.addItem({ name: "Drinking Glass", kind: "reusable" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: glass, qty: q(5), unitCost: 35 }] });
    await expect(postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-6), reason: "damaged" })).rejects.toThrow(/Drinking Glass/);
    expect((await f.item(glass)).qty).toBe(5000);
    expect((await f.moves(glass))).toHaveLength(1);
  });

  it("adjusts quantity with a reason and never changes the average cost", async () => {
    const f = await fixture();
    const glass = await f.addItem({ name: "Drinking Glass", kind: "reusable" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: glass, qty: q(5), unitCost: 35 }] });
    const down = await postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-2), reason: "damaged", note: "Dropped tray" });
    expect(down.docNo).toMatch(/^ADJ-/);
    await postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(1), reason: "other", reasonText: "Returned by caterer" });
    expect((await f.item(glass)).qty).toBe(4000);
    expect((await f.item(glass)).avg_cost).toBe(35);
    expect((await f.moves(glass)).slice(1).map((m) => [m.type, m.qty_delta, m.unit_cost, m.reason])).toEqual([
      ["adjust", -2000, 35, "Damaged"],
      ["adjust", 1000, 35, "Other: Returned by caterer"],
    ]);
    await expect(postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(1), reason: "" })).rejects.toThrow(/reason/i);
    await expect(postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(1), reason: "other" })).rejects.toThrow(/reason/i);
    await expect(postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: 0, reason: "found" })).rejects.toThrow(/zero/i);
  });

  it("a cost correction changes the average cost and not the quantity", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(12), unitCost: 500 }] });
    await postCostCorrection(f.db, OWNER, { itemId: id, newCost: 50.12345, reason: "Receipt typed with the wrong price" });
    expect((await f.item(id)).qty).toBe(12000);
    expect((await f.item(id)).avg_cost).toBe(50.1235);
    expect((await f.moves(id)).at(-1)).toMatchObject({ type: "adjust", qty_delta: 0, unit_cost: 50.1235, reason: "Receipt typed with the wrong price" });
    await expect(postCostCorrection(f.db, OWNER, { itemId: id, newCost: 10, reason: " " })).rejects.toThrow(/reason/i);
    await expect(postCostCorrection(f.db, OWNER, { itemId: id, newCost: -1, reason: "x" })).rejects.toThrow(/cost/i);
    // The next receipt averages against the corrected cost.
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(12), unitCost: 60 }] });
    expect((await f.item(id)).avg_cost).toBe(55.0618); // (12 × 50.1235 + 12 × 60) ÷ 24 = 55.06175 -> 55.0618
  });
});

describe("11. movements are immutable", async () => {
  it("the database refuses UPDATE and DELETE on movements", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await postReceipt(f.db, OWNER, { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] });
    await expect(f.db.run("update movements set qty_delta = 1")).rejects.toThrow(/immutable/);
    await expect(f.db.run("update movements set note = 'x' where id = (select min(id) from movements)")).rejects.toThrow(/immutable/);
    await expect(f.db.run("delete from movements")).rejects.toThrow(/immutable/);
    await expect(f.db.run("delete from movements where id = (select min(id) from movements)")).rejects.toThrow(/immutable/);
    expect((await f.moves())).toHaveLength(1);
    expect((await f.moves())[0].qty_delta).toBe(10000);
    await expect(f.db.run("truncate movements")).rejects.toThrow(/immutable/);
    // An item with movements cannot be deleted either.
    await expect(f.db.run("delete from items where id = $1", [id])).rejects.toThrow();
  });
});

describe("12. the cache equals the ledger", async () => {
  it("recompute matches after a mixed sequence; a corrupted cache is reported and rebuilt", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "Soap" });
    const chlorine = await f.addItem({ name: "Chlorine", unit: f.kg });
    const towel = await f.addItem({ name: "Bath Towel", kind: "reusable", category: f.linens });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(100), unitCost: 4.75 }, { itemId: chlorine, qty: q(12.5), unitCost: 181.3 }, { itemId: towel, qty: q(40), unitCost: 249.99 }] });
    await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(33) }] });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: chlorine, qty: q(3.275) }] });
    await postReceipt(f.db, STAFF, { lines: [{ itemId: soap, qty: q(48), unitCost: 5.1 }, { itemId: chlorine, qty: q(7.125), unitCost: 176.45 }, { itemId: soap, qty: q(7), unitCost: 4.9 }] });
    await postAdjustment(f.db, OWNER, { itemId: towel, qtyDelta: q(-2), reason: "lost" });
    await postCostCorrection(f.db, OWNER, { itemId: chlorine, newCost: 179.2, reason: "Wrong price typed" });
    await postReceipt(f.db, STAFF, { lines: [{ itemId: chlorine, qty: q(2.2), unitCost: 190 }, { itemId: towel, qty: q(6), unitCost: 262.5 }] });
    const session = await startCount(f.db, STAFF, { scope: "all" });
    await saveCountLine(f.db, session.sessionId, towel, q(41));
    await saveCountLine(f.db, session.sessionId, soap, q(125));
    await postCount(f.db, STAFF, session.sessionId);
    await postUse(f.db, STAFF, { purpose: "other", purposeText: "Spill", lines: [{ itemId: chlorine, qty: q(0.5) }] });

    const replay = await recompute(f.db);
    for (const id of [soap, chlorine, towel]) {
      expect(replay.get(id)).toEqual({ qty: (await f.item(id)).qty, avgCost: (await f.item(id)).avg_cost });
    }
    expect((await f.item(soap)).qty).toBe(125000);
    expect(await checkLedger(f.db)).toEqual([]);

    await f.db.run("update items set qty = qty + 5000 where id = $1", [soap]);
    await f.db.run("update items set avg_cost = 1 where id = $1", [towel]);
    const diffs = await checkLedger(f.db);
    expect(diffs.map((d) => d.itemId).sort()).toEqual([soap, towel].sort());
    expect(diffs.find((d) => d.itemId === soap)).toMatchObject({ cachedQty: 130000, ledgerQty: 125000 });
    await expect(rebuildFromLedger(f.db, STAFF)).rejects.toThrow(/owner/i);
    expect(await rebuildFromLedger(f.db, OWNER)).toBe(2);
    expect(await checkLedger(f.db)).toEqual([]);
    expect((await f.item(soap)).qty).toBe(125000);
  });
});

describe("13. double submit", async () => {
  it("the same form key posts once and returns the first result", async () => {
    const f = await fixture();
    const id = await f.addItem();
    const input = { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] };
    const first = await postReceipt(f.db, STAFF, input, { formKey: "key-1" });
    const second = await postReceipt(f.db, STAFF, input, { formKey: "key-1" });
    expect(second.docNo).toBe(first.docNo);
    expect(second.duplicate).toBe(true);
    expect(second.lines).toEqual(first.lines);
    expect((await f.moves())).toHaveLength(1);
    expect((await f.item(id)).qty).toBe(10000);
    const use = { purpose: "pool", lines: [{ itemId: id, qty: q(4) }] };
    const u1 = await postUse(f.db, STAFF, use, { formKey: "key-2" });
    const u2 = await postUse(f.db, STAFF, use, { formKey: "key-2" });
    expect(u2.docNo).toBe(u1.docNo);
    expect((await f.item(id)).qty).toBe(6000);
    await postAdjustment(f.db, OWNER, { itemId: id, qtyDelta: q(-1), reason: "lost" }, { formKey: "key-3" });
    await postAdjustment(f.db, OWNER, { itemId: id, qtyDelta: q(-1), reason: "lost" }, { formKey: "key-3" });
    expect((await f.item(id)).qty).toBe(5000);
    // A different key posts again.
    await postUse(f.db, STAFF, use, { formKey: "key-4" });
    expect((await f.item(id)).qty).toBe(1000);
    // A failed posting does not burn its key.
    await expect(postUse(f.db, STAFF, use, { formKey: "key-5" })).rejects.toThrow(/Cannot use/);
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: q(1) }] }, { formKey: "key-5" });
    expect((await f.item(id)).qty).toBe(0);
  });
});

describe("14. low stock", async () => {
  it("at the minimum is low; one thousandth above is not; inactive is never low", async () => {
    expect(isLow({ qty: 5000, min_on_hand: 5000, active: true })).toBe(true);
    expect(isLow({ qty: 5001, min_on_hand: 5000, active: true })).toBe(false);
    expect(isLow({ qty: 0, min_on_hand: 0, active: true })).toBe(true);
    expect(isLow({ qty: 0, min_on_hand: 5000, active: false })).toBe(false);

    const f = await fixture();
    const atMin = await f.addItem({ min: 5000 });
    const above = await f.addItem({ min: 5000 });
    const inactive = await f.addItem({ min: 5000, active: false });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: atMin, qty: 5000, unitCost: 1 }, { itemId: above, qty: 5001, unitCost: 1 }] });
    expect(await lowStockCount(f.db)).toBe(1);
    expect(inactive).toBeGreaterThan(0);
  });
});
