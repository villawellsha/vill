import { describe, expect, it } from "vitest";
import { seed } from "@/lib/seed";
import { citiesOf, listProvinces } from "@/lib/ph";
import { count, testDb } from "./helpers";

describe("schema and seed catalogue", () => {
  const t = testDb();
  it("seeds 12 products in 3 categories with 4 featured", async () => {
    await seed(t.db);
    expect(await count(t.db, "products")).toBe(12);
    expect(await t.db.all("select distinct category from products")).toHaveLength(3);
    expect((await t.db.get<{ n: number }>("select count(*)::int as n from products where featured"))?.n).toBe(4);
  });
  it("rolls a transaction back when it throws, and reuses the outer one when nested", async () => {
    await expect(
      t.db.tx(async (a) => {
        await a.tx((b) => b.run("insert into settings (key, value) values ('x', '1')"));
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    expect(await t.db.get("select 1 from settings where key = 'x'")).toBeUndefined();
  });
});

describe("Philippine address list", () => {
  it("has Metro Manila as one entry with 16 cities and 1 municipality", () => {
    const provinces = listProvinces();
    expect(provinces.length).toBeGreaterThanOrEqual(81);
    expect(provinces.filter((p) => p.name === "Metro Manila")).toHaveLength(1);
    const metro = citiesOf("metro-manila")!;
    expect(metro).toHaveLength(17);
    expect(metro.filter((c) => c !== "Pateros")).toHaveLength(16);
  });
  it("files Cebu City under Cebu and gives every province at least one city", () => {
    expect(citiesOf("cebu")).toContain("Cebu City");
    for (const p of listProvinces()) expect(citiesOf(p.slug)!.length).toBeGreaterThan(0);
    expect(citiesOf("../../package")).toBeNull();
  });
});

describe("reset", () => {
  const t = testDb();
  it("empties the app's own schema without dropping it, and leaves other schemas alone", async () => {
    const { resetSchema } = await import("@/lib/schema");
    await seed(t.db);
    await t.db.run("create schema if not exists other");
    await t.db.run("create table if not exists other.keep (id integer)");
    await t.db.run("create function shop.leftover() returns integer language sql as 'select 1'");
    const before = await t.db.get<{ oid: number }>("select oid::int as oid from pg_namespace where nspname = 'shop'");
    await resetSchema(t.db, "shop");
    const after = await t.db.get<{ oid: number }>("select oid::int as oid from pg_namespace where nspname = 'shop'");
    expect(after!.oid).toBe(before!.oid);
    expect(await count(t.db, "products")).toBe(0);
    expect(await count(t.db, "orders")).toBe(0);
    expect(await count(t.db, "settings")).toBe(7);
    expect(await t.db.get("select 1 as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'shop'")).toBeUndefined();
    expect(await t.db.get("select 1 as f from pg_tables where schemaname = 'other' and tablename = 'keep'")).toBeTruthy();
  });
});
