import type { Db } from "./db-core";
import type { Settings } from "./types";

/**
 * Starting values (spec section 7). The GCash number is a placeholder, and the
 * room total and preparation time are assumptions the owner should confirm;
 * all of them are changed in /admin/settings.
 */
export const DEFAULT_SETTINGS: Record<string, string> = {
  gcash_number: "0917 000 0000",
  gcash_name: "Villa Wellsha",
  deposit_percent: "50",
  full_payment_days: "2",
  prep_minutes: "120",
  guest_rooms_total: "3",
  max_days_ahead: "365",
};

export function getSettings(db: Db): Settings {
  const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const map: Record<string, string> = { ...DEFAULT_SETTINGS };
  for (const row of rows) map[row.key] = row.value;
  const int = (key: string) => {
    const n = Number(map[key]);
    return Number.isFinite(n) ? Math.trunc(n) : Number(DEFAULT_SETTINGS[key]);
  };
  return {
    gcashNumber: map.gcash_number,
    gcashName: map.gcash_name,
    depositPercent: int("deposit_percent"),
    fullPaymentDays: int("full_payment_days"),
    prepMinutes: int("prep_minutes"),
    guestRoomsTotal: int("guest_rooms_total"),
    maxDaysAhead: int("max_days_ahead"),
  };
}

export function setSetting(db: Db, key: string, value: string) {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
