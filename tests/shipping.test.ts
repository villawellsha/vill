import { describe, expect, it } from "vitest";
import provinces from "@/content/ph/provinces.json";
import { orderTotals, REGION_GROUP, regionGroupFor, shippingFee } from "@/lib/shipping";

const rates = { freeShippingThreshold: 1500, shippingFee: { ncr: 100, luzon: 150, vismin: 200 } };

describe("shipping (spec 4.3, test 4)", () => {
  it("charges the region fee at ₱1,499 and nothing at exactly ₱1,500", () => {
    expect(shippingFee(1499, "ncr", rates)).toBe(100);
    expect(shippingFee(1500, "ncr", rates)).toBe(0);
    expect(shippingFee(1501, "vismin", rates)).toBe(0);
  });
  it("gives each region group its own fee", () => {
    expect(shippingFee(500, "ncr", rates)).toBe(100);
    expect(shippingFee(500, "luzon", rates)).toBe(150);
    expect(shippingFee(500, "vismin", rates)).toBe(200);
  });
  it("matches the worked examples", () => {
    expect(orderTotals(3 * 450, "ncr", rates)).toEqual({ subtotal: 1350, shippingFee: 100, total: 1450 });
    expect(orderTotals(2 * 750, "ncr", rates)).toEqual({ subtotal: 1500, shippingFee: 0, total: 1500 });
  });
  it("follows a changed threshold", () => {
    expect(shippingFee(999, "luzon", { ...rates, freeShippingThreshold: 1000 })).toBe(150);
    expect(shippingFee(1000, "luzon", { ...rates, freeShippingThreshold: 1000 })).toBe(0);
  });
});

describe("province to region group map", () => {
  it("covers every province in the bundled list, and nothing else", () => {
    for (const p of provinces) expect(regionGroupFor(p.slug), p.name).toMatch(/^(ncr|luzon|vismin)$/);
    expect(Object.keys(REGION_GROUP).sort()).toEqual(provinces.map((p) => p.slug).sort());
  });
  it("puts sample provinces in the right group", () => {
    expect(regionGroupFor("metro-manila")).toBe("ncr");
    expect(Object.values(REGION_GROUP).filter((g) => g === "ncr")).toHaveLength(1);
    for (const slug of ["laguna", "benguet", "palawan", "albay", "batanes"]) expect(regionGroupFor(slug), slug).toBe("luzon");
    for (const slug of ["cebu", "iloilo", "leyte", "davao-del-sur", "sulu", "negros-occidental"]) expect(regionGroupFor(slug), slug).toBe("vismin");
    expect(regionGroupFor("atlantis")).toBeNull();
  });
});
