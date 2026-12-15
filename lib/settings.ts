import { z } from "zod";
import { writeTx, type Db } from "./db-core";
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
  /** True while the store holds the fictional demo catalogue (set by `npm run seed`): the storefront says so on every page. */
  demoCatalogue: boolean;
};

export async function getSettings(db: Db): Promise<Settings> {
  const rows = await db.all<{ key: string; value: string }>("select key, value from settings");
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]));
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
    demoCatalogue: stored.demo_catalogue === "1",
  };
}

export async function setSetting(db: Db, key: string, value: string): Promise<void> {
  await db.run("insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [key, value]);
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

export async function saveSettings(db: Db, raw: unknown): Promise<void> {
  const values = settingsSchema.parse(raw);
  await writeTx(db, async (t) => {
    for (const [key, value] of Object.entries(values)) await setSetting(t, key, String(value));
  });
}
