// Shipping rules (spec 4.3). Pure functions: no database, safe in the browser.
import type { RegionGroup } from "./types";

const LUZON = [
  "abra", "albay", "apayao", "aurora", "bataan", "batanes", "batangas", "benguet", "bulacan", "cagayan",
  "camarines-norte", "camarines-sur", "catanduanes", "cavite", "ifugao", "ilocos-norte", "ilocos-sur", "isabela",
  "kalinga", "la-union", "laguna", "marinduque", "masbate", "mountain-province", "nueva-ecija", "nueva-vizcaya",
  "occidental-mindoro", "oriental-mindoro", "palawan", "pampanga", "pangasinan", "quezon", "quirino", "rizal",
  "romblon", "sorsogon", "tarlac", "zambales",
];

const VISAYAS_MINDANAO = [
  // Visayas
  "aklan", "antique", "biliran", "bohol", "capiz", "cebu", "eastern-samar", "guimaras", "iloilo", "leyte",
  "negros-occidental", "negros-oriental", "northern-samar", "samar", "siquijor", "southern-leyte",
  // Mindanao
  "agusan-del-norte", "agusan-del-sur", "basilan", "bukidnon", "camiguin", "cotabato", "davao-de-oro",
  "davao-del-norte", "davao-del-sur", "davao-occidental", "davao-oriental", "dinagat-islands", "lanao-del-norte",
  "lanao-del-sur", "maguindanao-del-norte", "maguindanao-del-sur", "misamis-occidental", "misamis-oriental",
  "sarangani", "south-cotabato", "sultan-kudarat", "sulu", "surigao-del-norte", "surigao-del-sur", "tawi-tawi",
  "zamboanga-del-norte", "zamboanga-del-sur", "zamboanga-sibugay",
];

/** Province slug (content/ph/provinces.json) to shipping region group. Kept by hand. */
export const REGION_GROUP: Record<string, RegionGroup> = {
  "metro-manila": "ncr",
  ...Object.fromEntries(LUZON.map((slug) => [slug, "luzon" as const])),
  ...Object.fromEntries(VISAYAS_MINDANAO.map((slug) => [slug, "vismin" as const])),
};

export const regionGroupFor = (provinceSlug: string): RegionGroup | null =>
  Object.prototype.hasOwnProperty.call(REGION_GROUP, provinceSlug) ? REGION_GROUP[provinceSlug] : null;

export type ShippingRates = { freeShippingThreshold: number; shippingFee: Record<RegionGroup, number> };

/** Free once the subtotal reaches the threshold, otherwise the region's fee. */
export function shippingFee(subtotal: number, group: RegionGroup, rates: ShippingRates): number {
  return subtotal >= rates.freeShippingThreshold ? 0 : rates.shippingFee[group];
}

export function orderTotals(subtotal: number, group: RegionGroup, rates: ShippingRates) {
  const fee = shippingFee(subtotal, group, rates);
  return { subtotal, shippingFee: fee, total: subtotal + fee };
}
