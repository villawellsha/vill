import { z } from "zod";
import { all, run, transaction, type Db } from "./db-core";
import { DEFAULT_SETTINGS } from "./schema";
import type { RegionGroup } from "./types";

export type Settings = {
  freeShippingThreshold: number;
  gcashNumber: string;
  gcashName: string;
  shippingFee: Record<RegionGroup, number>;
  lowStockThreshold: number;
  /** Which product the homepage hero is built around; null picks the first featured one. */
  heroProductId: number | null;
};

export function getSettings(db: Db): Settings {
  const stored = Object.fromEntries(all<{ key: string; value: string }>(db, "SELECT key, value FROM settings").map((r) => [r.key, r.value]));
  const text = (key: string) => stored[key] ?? DEFAULT_SETTINGS[key] ?? "";
  const whole = (key: string) => {
    const n = Number(text(key));
    return Number.isInteger(n) && n >= 0 ? n : Number(DEFAULT_SETTINGS[key]);
  };
  const hero = Number(stored.hero_product_id);
  return {
    freeShippingThreshold: whole("free_shipping_threshold"),
    gcashNumber: text("gcash_number"),
    gcashName: text("gcash_name"),
    shippingFee: { ncr: whole("shipping_fee_ncr"), luzon: whole("shipping_fee_luzon"), vismin: whole("shipping_fee_vismin") },
    lowStockThreshold: whole("low_stock_threshold"),
    heroProductId: Number.isInteger(hero) && hero > 0 ? hero : null,
  };
}

export function setSetting(db: Db, key: string, value: string) {
  run(db, "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
}

const pesos = (label: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[₱,\s]/g, ""))
    .refine((v) => /^\d{1,7}$/.test(v), `${label}: enter a whole number of pesos, like 150.`)
    .transform(Number);

export const settingsSchema = z.object({
  free_shipping_threshold: pesos("Free-shipping threshold"),
  gcash_number: z
    .string()
    .trim()
    .refine((v) => /^(09\d{9}|\+639\d{9})$/.test(v.replace(/[\s-]/g, "")), "GCash number: enter a mobile number like 0917 000 0000."),
  gcash_name: z.string().trim().min(1, "GCash account name is required.").max(80, "GCash account name is too long."),
  shipping_fee_ncr: pesos("Metro Manila fee"),
  shipping_fee_luzon: pesos("Luzon fee"),
  shipping_fee_vismin: pesos("Visayas and Mindanao fee"),
  low_stock_threshold: z
    .string()
    .trim()
    .refine((v) => /^\d{1,4}$/.test(v), "Low-stock level: enter a whole number, like 5.")
    .transform(Number),
});

export function saveSettings(db: Db, raw: unknown): void {
  const values = settingsSchema.parse(raw);
  transaction(db, () => {
    for (const [key, value] of Object.entries(values)) setSetting(db, key, String(value));
  });
}
