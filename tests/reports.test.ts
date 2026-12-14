import { describe, expect, it } from "vitest";
import { dashboard } from "@/lib/dashboard";
import { parseCsv } from "@/lib/csv";
import { losses, mostUsed, REPORTS, reportCsv, shoppingList, stockValueByCategory, unusedStock, usageByPurpose } from "@/lib/reports";
import { postAdjustment, postCount, postReceipt, postUse, saveCountLine, startCount } from "@/lib/stock";
import { at, fixture, OWNER, STAFF, TODAY } from "./helpers";

const q = (n: number) => Math.round(n * 1000);

describe("15. reports", () => {
  it("shopping list: shortfall and restock estimate match hand-worked figures, grouped by last supplier", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "Soap", min: q(50) });
    const chlorine = await f.addItem({ name: "Chlorine", unit: f.kg, min: q(10) });
    const atMin = await f.addItem({ name: "At minimum", min: q(5) });
    const fine = await f.addItem({ name: "Plenty", min: q(5) });
    const inactive = await f.addItem({ name: "Inactive", min: q(5), active: false });
    await postReceipt(f.db, OWNER, { supplierId: f.supplierA, lines: [{ itemId: soap, qty: q(60), unitCost: 10 }, { itemId: chlorine, qty: q(4), unitCost: 170 }] }, { seedAt: at(20) });
    // The most recent receipt decides the supplier and the unit cost.
    await postReceipt(f.db, OWNER, { supplierId: f.supplierB, lines: [{ itemId: soap, qty: q(10), unitCost: 12.5 }, { itemId: chlorine, qty: q(1), unitCost: 180.25 }, { itemId: atMin, qty: q(5), unitCost: 8 }, { itemId: fine, qty: q(6), unitCost: 8 }] }, { seedAt: at(10) });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: soap, qty: q(50) }, { itemId: chlorine, qty: q(2.5) }] }, { seedAt: at(5) });

    const list = await shoppingList(f.db);
    expect(list.count).toBe(3);
    expect(list.groups.map((g) => g.supplier)).toEqual(["Sample Supplier B"]);
    const rows = Object.fromEntries(list.groups[0].rows.map((r) => [r.name, r]));
    // Soap: 20 on hand, minimum 50 -> short 30 × ₱12.50 = ₱375.00
    expect(rows["Soap"]).toMatchObject({ qty: 20000, shortfall: 30000, lastCost: 12.5, estimateCentavos: 37500 });
    // Chlorine: 2.5 kg on hand, minimum 10 -> short 7.5 × ₱180.25 = ₱1,351.875 -> ₱1,351.88
    expect(rows["Chlorine"]).toMatchObject({ qty: 2500, shortfall: 7500, lastCost: 180.25, estimateCentavos: 135188 });
    expect(rows["At minimum"]).toMatchObject({ shortfall: 0, estimateCentavos: 0 });
    expect(rows["Plenty"]).toBeUndefined();
    expect(list.totalCentavos).toBe(37500 + 135188);
    expect(inactive).toBeGreaterThan(0);
  });

  it("usage by purpose sums to the total value used in the last 30 days", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "Soap" });
    const coffee = await f.addItem({ name: "Coffee", unit: f.kg });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(100), unitCost: 4.5 }, { itemId: coffee, qty: q(10), unitCost: 333.33 }] }, { seedAt: at(50) });
    await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(10) }] }, { seedAt: at(40) }); // outside the window
    await postUse(f.db, STAFF, { purpose: "guest_rooms", lines: [{ itemId: soap, qty: q(20) }] }, { seedAt: at(29) }); // ₱90.00
    await postUse(f.db, STAFF, { purpose: "kitchen", lines: [{ itemId: coffee, qty: q(1.5) }] }, { seedAt: at(3) }); // ₱499.995 -> ₱500.00
    await postUse(f.db, STAFF, { purpose: "event", lines: [{ itemId: coffee, qty: q(0.25) }, { itemId: soap, qty: q(2) }] }, { seedAt: at(0, "08:00:00") }); // ₱83.33 + ₱9.00
    await postAdjustment(f.db, OWNER, { itemId: soap, qtyDelta: q(-5), reason: "lost" }, { seedAt: at(2) }); // not a use

    const report = await usageByPurpose(f.db, TODAY);
    const by = Object.fromEntries(report.rows.map((r) => [r.purpose, r.valueCentavos]));
    expect(by).toEqual({ guest_rooms: 9000, event: 9233, pool: 0, kitchen: 50000, cleaning: 0, other: 0 });
    expect(report.totalCentavos).toBe(9000 + 9233 + 50000);
    expect(report.rows.reduce((sum, r) => sum + r.valueCentavos, 0)).toBe(report.totalCentavos);
    expect(report.rows.reduce((sum, r) => sum + r.sharePct, 0)).toBeCloseTo(100, 5);
  });

  it("most used ranks consumables by quantity used in 30 days", async () => {
    const f = await fixture();
    const a = await f.addItem({ name: "A" });
    const b = await f.addItem({ name: "B" });
    const c = await f.addItem({ name: "C" });
    await postReceipt(f.db, OWNER, { lines: [a, b, c].map((itemId) => ({ itemId, qty: q(500), unitCost: 2 })) }, { seedAt: at(50) });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: a, qty: q(400) }] }, { seedAt: at(31) }); // too old
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: a, qty: q(5) }, { itemId: b, qty: q(30) }] }, { seedAt: at(12) });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: b, qty: q(12.5) }] }, { seedAt: at(1) });
    const rows = await mostUsed(f.db, TODAY);
    expect(rows.map((r) => [r.name, r.usedQty, r.valueCentavos, r.qty])).toEqual([
      ["B", 42500, 8500, 457500],
      ["A", 5000, 1000, 95000],
    ]);
  });

  it("losses lists only negative adjustments, including count variances", async () => {
    const f = await fixture();
    const towel = await f.addItem({ name: "Bath Towel", kind: "reusable", category: f.linens });
    const glass = await f.addItem({ name: "Glass", kind: "reusable" });
    const soap = await f.addItem({ name: "Soap" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: towel, qty: q(40), unitCost: 250 }, { itemId: glass, qty: q(100), unitCost: 35.5 }, { itemId: soap, qty: q(10), unitCost: 5 }] }, { seedAt: at(95) });
    await postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-9), reason: "damaged" }, { seedAt: at(91) }); // older than 90 days
    await postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(-6), reason: "damaged" }, { seedAt: at(20) }); // ₱213.00
    await postAdjustment(f.db, OWNER, { itemId: glass, qtyDelta: q(2), reason: "found" }, { seedAt: at(19) }); // positive: not a loss
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: soap, qty: q(3) }] }, { seedAt: at(18) }); // a use: not a loss
    const session = await startCount(f.db, STAFF, { scope: "category", categoryId: f.linens }, { seedAt: at(14, "09:00:00") });
    await saveCountLine(f.db, session.sessionId, towel, q(37));
    await postCount(f.db, STAFF, session.sessionId, { seedAt: at(14, "10:00:00") }); // −3 × ₱250 = ₱750.00

    const report = await losses(f.db, TODAY);
    expect(report.rows.map((r) => [r.name, r.qtyDelta, r.valueCentavos, r.reason, r.actorName])).toEqual([
      ["Bath Towel", -3000, 75000, "count variance", "Sam"],
      ["Glass", -6000, 21300, "Damaged", "Olive"],
    ]);
    expect(report.totalCentavos).toBe(96300);
  });

  it("unused stock ignores adjustments and excludes reusable items and items with no stock", async () => {
    const f = await fixture();
    const stale = await f.addItem({ name: "Stale" });
    const staleAdjusted = await f.addItem({ name: "Stale but adjusted" });
    const recentUse = await f.addItem({ name: "Recently used" });
    const recentReceipt = await f.addItem({ name: "Recently received" });
    const empty = await f.addItem({ name: "Empty" });
    const towel = await f.addItem({ name: "Towel", kind: "reusable" });
    const edge = await f.addItem({ name: "Edge 59 days" });
    await postReceipt(f.db, OWNER, { lines: [stale, staleAdjusted, recentUse, recentReceipt, empty, towel].map((itemId) => ({ itemId, qty: q(10), unitCost: 20 })) }, { seedAt: at(75) });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: empty, qty: q(10) }] }, { seedAt: at(70) });
    await postAdjustment(f.db, OWNER, { itemId: staleAdjusted, qtyDelta: q(-1), reason: "lost" }, { seedAt: at(3) });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: recentUse, qty: q(1) }] }, { seedAt: at(10) });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: recentReceipt, qty: q(1), unitCost: 20 }] }, { seedAt: at(10) });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: edge, qty: q(1), unitCost: 20 }] }, { seedAt: at(59) });

    const rows = await unusedStock(f.db, TODAY);
    expect(rows.map((r) => [r.name, r.days, r.valueCentavos] as const).sort((a, b) => a[0].localeCompare(b[0]))).toEqual([
      ["Stale", 75, 20000],
      ["Stale but adjusted", 75, 18000],
    ]);
  });

  it("stock value by category sums to the dashboard total", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "Soap" });
    const chlorine = await f.addItem({ name: "Chlorine", unit: f.kg });
    const towel = await f.addItem({ name: "Towel", kind: "reusable", category: f.linens });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(33), unitCost: 4.3333 }, { itemId: chlorine, qty: q(2.345), unitCost: 181.37 }, { itemId: towel, qty: q(41), unitCost: 249.99 }] });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(7), unitCost: 5.01 }] });
    const report = await stockValueByCategory(f.db);
    const dash = await dashboard(f.db, TODAY);
    expect(report.rows.reduce((sum, r) => sum + r.valueCentavos, 0)).toBe(report.totalCentavos);
    expect(report.totalCentavos).toBe(dash.totalValueCentavos);
    expect(dash.consumableValueCentavos + dash.reusableValueCentavos).toBe(dash.totalValueCentavos);
    expect(report.rows.find((r) => r.category === "Linens")).toMatchObject({ items: 1, valueCentavos: 1024959 });
    expect(report.rows.reduce((sum, r) => sum + r.sharePct, 0)).toBeCloseTo(100, 5);
  });

  it("every report has a CSV with a byte-order mark, CRLF line endings and a dated file name", async () => {
    const f = await fixture();
    const soap = await f.addItem({ name: "=Soap", sku: "0012", min: q(50) });
    await postReceipt(f.db, OWNER, { supplierId: f.supplierA, lines: [{ itemId: soap, qty: q(10), unitCost: 5 }] }, { seedAt: at(5) });
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: soap, qty: q(1) }] }, { seedAt: at(4) });
    await postAdjustment(f.db, OWNER, { itemId: soap, qtyDelta: q(-1), reason: "lost" }, { seedAt: at(3) });
    expect(REPORTS.map((r) => r.key)).toEqual(["shopping-list", "usage-by-purpose", "most-used", "losses", "stock-value"]);
    for (const report of REPORTS) {
      const file = await reportCsv(f.db, OWNER, report.key, TODAY);
      expect(file.filename).toBe(`${report.key}-${TODAY}.csv`);
      expect(file.csv.charCodeAt(0)).toBe(0xfeff);
      expect(file.csv.includes("\r\n")).toBe(true);
      expect(/[^\r]\n/.test(file.csv)).toBe(false);
      expect(parseCsv(file.csv).length).toBeGreaterThan(1);
    }
    const csv = (await reportCsv(f.db, OWNER, "shopping-list", TODAY)).csv;
    expect(csv).toContain('"=""0012"""'); // leading zeros survive in Excel
    expect(csv).toContain("'=Soap"); // formula neutralised
    await expect(reportCsv(f.db, OWNER, "nope", TODAY)).rejects.toThrow();
  });
});
