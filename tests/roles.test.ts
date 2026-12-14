import { describe, expect, it } from "vitest";
import { createItem, getItem, itemHistory, listItems, updateItem } from "@/lib/items";
import { docMovements, listMovements } from "@/lib/movements";
import { reportCsv } from "@/lib/reports";
import { addCategory, addSupplier, addUnit, deleteCategory, renameCategory, saveMinimums, setSupplierActive } from "@/lib/settings";
import { postAdjustment, postCostCorrection, postReceipt, postUse, rebuildFromLedger } from "@/lib/stock";
import { fixture, OWNER, STAFF, TODAY } from "./helpers";

const q = (n: number) => Math.round(n * 1000);

describe("16. roles", async () => {
  it("a staff session is rejected by item editing, adjustments, settings and report downloads", async () => {
    const f = await fixture();
    const id = await f.addItem({ name: "Soap" });
    await postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] });
    const base = { sku: "NEW-0001", name: "New", categoryId: f.amenities, unitId: f.pc, kind: "consumable" as const, minOnHand: 0, storageNote: null };
    const owner = /owner/i;
    await expect(createItem(f.db, STAFF, base)).rejects.toThrow(owner);
    await expect(updateItem(f.db, STAFF, id, { ...base, active: true })).rejects.toThrow(owner);
    await expect(postAdjustment(f.db, STAFF, { itemId: id, qtyDelta: q(-1), reason: "lost" })).rejects.toThrow(owner);
    await expect(postCostCorrection(f.db, STAFF, { itemId: id, newCost: 1, reason: "x" })).rejects.toThrow(owner);
    await expect(addCategory(f.db, STAFF, "X")).rejects.toThrow(owner);
    await expect(renameCategory(f.db, STAFF, f.amenities, "X")).rejects.toThrow(owner);
    await expect(deleteCategory(f.db, STAFF, f.linens)).rejects.toThrow(owner);
    await expect(addUnit(f.db, STAFF, "X")).rejects.toThrow(owner);
    await expect(addSupplier(f.db, STAFF, { name: "X", contact: "" })).rejects.toThrow(owner);
    await expect(setSupplierActive(f.db, STAFF, f.supplierA, false)).rejects.toThrow(owner);
    await expect(saveMinimums(f.db, STAFF, [{ itemId: id, minOnHand: 5000 }])).rejects.toThrow(owner);
    await expect(rebuildFromLedger(f.db, STAFF)).rejects.toThrow(owner);
    for (const key of ["shopping-list", "usage-by-purpose", "most-used", "losses", "stock-value"]) {
      await expect(reportCsv(f.db, STAFF, key, TODAY)).rejects.toThrow(owner);
    }
    // Nothing changed.
    expect((await f.item(id))).toMatchObject({ qty: 10000, avg_cost: 5, min_on_hand: 0 });
    expect((await f.moves())).toHaveLength(1);
    expect(await f.db.get("select count(*)::int as n from categories")).toEqual({ n: 2 });
  });

  it("staff can receive, use and read, but never get a cost or value figure", async () => {
    const f = await fixture();
    const id = await f.addItem({ name: "Soap" });
    const receipt = await postReceipt(f.db, STAFF, { lines: [{ itemId: id, qty: q(10), unitCost: 5.55 }] });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: id, qty: q(1) }] });
    expect(JSON.stringify(receipt)).not.toContain("5.55");

    const ownerView = (await listItems(f.db, "owner", {}))[0];
    expect(ownerView).toMatchObject({ avgCost: 5.55, valueCentavos: 4995 });
    const staffViews = [
      await listItems(f.db, "staff", {}),
      await listItems(f.db, "staff", { sort: "value" }),
      await getItem(f.db, "staff", id),
      await itemHistory(f.db, "staff", id),
      await listMovements(f.db, "staff", {}),
      await docMovements(f.db, "staff", receipt.docNo),
    ];
    for (const view of staffViews) {
      const text = JSON.stringify(view);
      expect(text).not.toContain("5.55");
      expect(text).not.toContain("4995");
    }
    expect((await listItems(f.db, "staff", {}))[0]).toMatchObject({ avgCost: null, valueCentavos: null });
    expect((await listMovements(f.db, "staff", {})).rows[0].unitCost).toBeNull();
    expect((await listMovements(f.db, "owner", {})).rows[0].unitCost).toBe(5.55);
  });

  it("the owner can create an item with an opening receipt, and kind is locked once used", async () => {
    const f = await fixture();
    const id = await createItem(f.db, OWNER, {
      sku: "amn-0100", name: "Lotion", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: q(5), storageNote: "Shelf B",
      openingQty: q(12), openingCost: 7.25,
    });
    expect((await f.item(id))).toMatchObject({ qty: 12000, avg_cost: 7.25, min_on_hand: 5000 });
    expect((await f.moves(id))[0]).toMatchObject({ type: "receive", ref_no: "OPENING", qty_delta: 12000, unit_cost: 7.25, actor_name: "Olive" });
    const edit = { sku: "AMN-0100", name: "Body Lotion", categoryId: f.amenities, unitId: f.pc, minOnHand: q(6), storageNote: null, active: true };
    await updateItem(f.db, OWNER, id, { ...edit, kind: "reusable" }); // no use yet: allowed
    await updateItem(f.db, OWNER, id, { ...edit, kind: "consumable" });
    await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: id, qty: q(1) }] });
    await expect(updateItem(f.db, OWNER, id, { ...edit, kind: "reusable" })).rejects.toThrow(/kind/i);
    await updateItem(f.db, OWNER, id, { ...edit, kind: "consumable" });
    // Editing never touches quantity or average cost.
    expect((await f.item(id))).toMatchObject({ qty: 11000, avg_cost: 7.25, min_on_hand: 6000 });
    await expect(createItem(f.db, OWNER, { sku: "AMN-0100", name: "Dup", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: 0, storageNote: null })).rejects.toThrow(/SKU/);
    // A failed opening receipt rolls the new item back too.
    await expect(createItem(f.db, OWNER, { sku: "AMN-0101", name: "Bad", categoryId: f.amenities, unitId: f.pc, kind: "consumable", minOnHand: 0, storageNote: null, openingQty: q(1), openingCost: -5 })).rejects.toThrow();
    expect(await f.db.get("select count(*)::int as n from items where sku = 'AMN-0101'")).toEqual({ n: 0 });
  });

  it("settings: nothing in use can be deleted", async () => {
    const f = await fixture();
    await f.addItem();
    await expect(deleteCategory(f.db, OWNER, f.amenities)).rejects.toThrow(/in use/i);
    await deleteCategory(f.db, OWNER, f.linens);
    await expect(addCategory(f.db, OWNER, "guest amenities")).rejects.toThrow(/already/i);
    expect(await addCategory(f.db, OWNER, "Garden")).toBeGreaterThan(0);
  });
});
