import { describe, expect, it } from "vitest";
import { all, get, openDatabase } from "@/lib/db-core";
import { seed } from "@/lib/seed";
import { citiesOf, listProvinces } from "@/lib/ph";

describe("schema and seed catalogue", () => {
  it("seeds 12 products in 3 categories with 4 featured", () => {
    const db = openDatabase(":memory:");
    seed(db);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM products")?.n).toBe(12);
    expect(all(db, "SELECT DISTINCT category FROM products")).toHaveLength(3);
    expect(get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM products WHERE featured = 1")?.n).toBe(4);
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
