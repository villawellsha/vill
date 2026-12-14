import { query } from "@/lib/db";
import type { Settings } from "@/lib/types";

export const DEFAULT_SETTINGS: Settings = {
  gcash_name: "",
  gcash_number: "09XX XXX XXXX (set me)",
  deposit_percent: 50,
  buffer_hours: 2,
  weekend_days: [5, 6, 0],
  business_name: "Villa Wellsha",
  address: "Lot 8, 107 Morena St., Villa Verde Subd., Novaliches, Quezon City",
  mobile_1: "0918 423 2041",
  mobile_2: "0968 273 8714",
  landline: "(02) 7003 5639",
  email: "villawellsha@gmail.com",
  facebook_url: "https://www.facebook.com/profile.php?id=61596502942921",
  airbnb_url: "",
  rates_are_placeholder: true,
};

export async function getSettings(): Promise<Settings> {
  const rows = await query<{ key: string; value: string }>("SELECT key, value FROM settings");
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const { key, value } of rows) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    try {
      out[key] = JSON.parse(value);
    } catch {
      /* ignore a corrupt value and keep the default */
    }
  }
  return out as unknown as Settings;
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULT_SETTINGS)) continue;
    await query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [
      key,
      JSON.stringify(value),
    ]);
  }
}
