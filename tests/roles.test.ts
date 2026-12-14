import { describe, expect, it } from "vitest";
import { createItem, getItem, itemHistory, listItems, updateItem } from "@/lib/items";
import { docMovements, listMovements } from "@/lib/movements";
import { reportCsv } from "@/lib/reports";
import { addCategory, addSupplier, addUnit, deleteCategory, renameCategory, saveMinimums, setSupplierActive } from "@/lib/settings";
import { postAdjustment, postCostCorrection, postReceipt, postUse, rebuildFromLedger } from "@/lib/stock";
import { fixture, OWNER, STAFF, TODAY } from "./helpers";

const q = (n: number) => Math.round(n * 1000);

describe("16. roles", () => {
  it("a staff session is rejected by item editing, adjustments, settings and report downloads", () => {
    const f = fixture();
    const id = f.addItem({ name: "Soap" });
    postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] });
    const base = { sku: "NEW-0001", name: "New", categoryId: f.amenities, unitId: f.pc, kind: "consumable" as const, minOnHand: 0, storageNote: null };
    const owner = /owner/i;
    expect(() => createItem(f.db, STAFF, base)).toThrow(owner);
    expect(() => updateItem(f.db, STAFF, id, { ...base, active: true })).toThrow(owner);
    expect(() => postAdjustment(f.db, STAFF, { itemId: id, qtyDelta: q(-1), reason: "lost" })).toThrow(owner);
    expect(() => postCostCorrection(f.db, STAFF, { itemId: id, newCost: 1, reason: "x" })).toThrow(owner);
    expect(() => addCategory(f.db, STAFF, "X")).toThrow(owner);
    expect(() => renameCategory(f.db, STAFF, f.amenities, "X")).toThrow(owner);
    expect(() => deleteCategory(f.db, STAFF, f.linens)).toThrow(owner);
    expect(() => addUnit(f.db, STAFF, "X")).toThrow(owner);
    expect(() => addSupplier(f.db, STAFF, { name: "X", contact: "" })).toThrow(owner);
    expect(() => setSupplierActive(f.db, STAFF, f.supplierA, false)).toThrow(owner);
    expect(() => saveMinimums(f.db, STAFF, [{ itemId: id, minOnHand: 5000 }])).toThrow(owner);
    expect(() => rebuildFromLedger(f.db, STAFF)).toThrow(owner);
    for (const key of ["shopping-list", "usage-by-purpose", "most-used", "losses", "stock-value"]) {
      expect(() => reportCsv(f.db, STAFF, key, TODAY)).toThrow(owner);
    }
    // Nothing changed.
    expect(f.item(id)).toMatchObject({ qty: 10000, avg_cost: 5, min_on_hand: 0 });
    expect(f.moves()).toHaveLength(1);
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM categories").get()).toEqual({ n: 2 });
  });

  it("staff can receive, use and read, but never get a cost or value figure", () => {
    const f = fixture();
    const id = f.addItem({ name: "Soap" });
    const receipt = postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 5.55 }] });
    postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: q(1) }] });
    expect(JSON.stringify(receipt)).not.toContain("5.55");

    const ownerView = listItems(f.db, "owner", {})[0];
    expect(ownerView).toMatchObject({ avgCost: 5.55, valueCentavos: 4995 });
    const staffViews = [
      listItems(f.db, "staff", {}),
      listItems(f.db, "staff", { sort: "value" }),
      getItem(f.db, "staff", id),
      itemHistory(f.db, "staff", id),
      listMovements(f.db, "staff", {}),
      docMovements(f.db, "staff", receipt.docNo),
    ];
    for (const view of staffViews) {
      const text = JSON.stringify(view);
      expect(text).not.toContain("5.55");
      expect(text).not.toContain("4995");
    }
    expect(listItems(f.db, "staff", {})[0]).toMatchObject({ avgCost: null, valueCentavos: null });
    expect(listMovements(f.db, "staff", {}).rows[0].unitCost).toBeNull();
    expect(listMovements(f.db, "owner", {}).rows[0].unitCost).toBe(5.55);
  });

  it("the owner can create an item with an opening receipt, and kind is locked once used", () => {
    const f = fixture();
    const id = createItem(f.db, OWNER, {
      sku: "amn-0100", name: "Lotion", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: q(5), storageNote: "Shelf B",
      openingQty: q(12), openingCost: 7.25,
    });
    expect(f.item(id)).toMatchObject({ qty: 12000, avg_cost: 7.25, min_on_hand: 5000 });
    expect(f.moves(id)[0]).toMatchObject({ type: "receive", ref_no: "OPENING", qty_delta: 12000, unit_cost: 7.25, actor_name: "Olive" });
    const edit = { sku: "AMN-0100", name: "Body Lotion", categoryId: f.amenities, unitId: f.pc, minOnHand: q(6), storageNote: null, active: true };
    updateItem(f.db, OWNER, id, { ...edit, kind: "reusable" }); // no use yet: allowed
    updateItem(f.db, OWNER, id, { ...edit, kind: "consumable" });
    postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: id, qty: q(1) }] });
    expect(() => updateItem(f.db, OWNER, id, { ...edit, kind: "reusable" })).toThrow(/kind/i);
    updateItem(f.db, OWNER, id, { ...edit, kind: "consumable" });
    // Editing never touches quantity or average cost.
    expect(f.item(id)).toMatchObject({ qty: 11000, avg_cost: 7.25, min_on_hand: 6000 });
    expect(() => createItem(f.db, OWNER, { sku: "AMN-0100", name: "Dup", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: 0, storageNote: null })).toThrow(/SKU/);
    // A failed opening receipt rolls the new item back too.
    expect(() => createItem(f.db, OWNER, { sku: "AMN-0101", name: "Bad", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: 0, storageNote: null, openingQty: q(1), openingCost: -5 })).toThrow();
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM items WHERE sku = 'AMN-0101'").get()).toEqual({ n: 0 });
  });

  it("settings: nothing in use can be deleted", () => {
    const f = fixture();
    f.addItem();
    expect(() => deleteCategory(f.db, OWNER, f.amenities)).toThrow(/in use/i);
    deleteCategory(f.db, OWNER, f.linens);
    expect(() => addCategory(f.db, OWNER, "guest amenities")).toThrow(/already/i);
    expect(addCategory(f.db, OWNER, "Garden")).toBeGreaterThan(0);
  });
});
