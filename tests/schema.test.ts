import { describe, expect, it } from "vitest";
import { openDatabase, run } from "@/lib/db-core";
import { formatCentavos, formatQty, parseCost, parseQty, parseSignedQty, qtyPlain, valueCentavos, withUnit } from "@/lib/qty";

describe("quantities are whole thousandths", () => {
  it("parses up to 3 decimals and nothing else", () => {
    expect(parseQty("2.5")).toBe(2500);
    expect(parseQty("20")).toBe(20000);
    expect(parseQty("0.125")).toBe(125);
    expect(parseQty(".5")).toBe(500);
    expect(parseQty("1,200")).toBe(1200000);
    expect(parseQty("0.1")! + parseQty("0.2")!).toBe(parseQty("0.3"));
    expect(parseQty("1.2345")).toBeNull();
    expect(parseQty("-1")).toBeNull();
    expect(parseQty("abc")).toBeNull();
    expect(parseQty("")).toBeNull();
    expect(parseSignedQty("-3")).toBe(-3000);
    expect(parseSignedQty("+2.5")).toBe(2500);
  });
  it("formats with the unit and drops needless zeros", () => {
    expect(withUnit(20000, "pc")).toBe("20 pc");
    expect(withUnit(2500, "kg")).toBe("2.5 kg");
    expect(formatQty(1234560)).toBe("1,234.56");
    expect(formatQty(-3000, true)).toBe("−3");
    expect(formatQty(3000, true)).toBe("+3");
    expect(qtyPlain(-2500)).toBe("-2.5");
  });
  it("handles money", () => {
    expect(parseCost("1,234.50")).toBe(1234.5);
    expect(parseCost("-1")).toBeNull();
    expect(parseCost("1.23456")).toBeNull();
    expect(valueCentavos(20000, 75)).toBe(150000);
    expect(formatCentavos(123450)).toBe("₱1,234.50");
  });
});

describe("schema", () => {
  it("refuses a negative cached quantity", () => {
    const db = openDatabase(":memory:");
    run(db, "INSERT INTO categories (name) VALUES ('A')");
    run(db, "INSERT INTO units (name) VALUES ('pc')");
    expect(() => run(db, "INSERT INTO items (sku, name, category_id, unit_id, kind, qty, created_at) VALUES ('X', 'X', 1, 1, 'consumable', -1, 'now')")).toThrow();
  });
});
