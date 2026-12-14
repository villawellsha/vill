import { describe, expect, it } from "vitest";
import { createSchema, emptySchema, schemaReady } from "@/lib/db-core";
import { fixture } from "./helpers";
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
  it("refuses a negative cached quantity, and keeps to its own schema", async () => {
    const f = await fixture();
    const id = await f.addItem();
    await expect(f.db.run("update items set qty = -1 where id = $1", [id])).rejects.toThrow();
    const tables = await f.db.all<{ table_schema: string }>("select table_schema from information_schema.tables where table_name in ('items', 'movements')");
    expect(tables.map((t) => t.table_schema)).toEqual(["stock", "stock"]);
  });
});

describe("emptying the schema", () => {
  it("drops the tables and functions inside it but never the schema itself", async () => {
    const f = await fixture();
    await f.addItem();
    await emptySchema(f.db);
    const left = await f.db.get<{ tables: number; functions: number; schemas: number }>(
      `select (select count(*)::int from pg_tables where schemaname = 'stock') as tables,
              (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'stock') as functions,
              (select count(*)::int from pg_namespace where nspname = 'stock') as schemas`,
    );
    expect(left).toEqual({ tables: 0, functions: 0, schemas: 1 });
    expect(await schemaReady(f.db)).toBe(false);
    await createSchema(f.db);
    expect(await schemaReady(f.db)).toBe(true);
  });
});
