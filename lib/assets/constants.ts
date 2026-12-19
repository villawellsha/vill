import type { AssetCondition, AssetConditionLogRow, KeyAction, KeyLogRow, MeterType } from "@/lib/supabase/database.types";

/** SPEC §5.2. The lists match supabase/migrations/0018_assets_keys_meters.sql. */

export const ASSET_CONDITIONS = ["good", "fair", "damaged", "missing"] as const satisfies readonly AssetCondition[];
export const ASSET_CONDITION_LABELS: Record<AssetCondition, string> = {
  good: "Good",
  fair: "Fair",
  damaged: "Damaged",
  missing: "Missing",
};

/** Worse is a higher number: a move-out compares against the move-in (rule 21). */
export const CONDITION_RANK: Record<AssetCondition, number> = { good: 0, fair: 1, damaged: 2, missing: 3 };

export const CONDITION_SOURCE_LABELS: Record<AssetConditionLogRow["source"], string> = {
  created: "Added",
  inspection: "Checklist",
  ticket: "Maintenance ticket",
};

export const KEY_ACTIONS = ["issued", "returned", "lost", "replaced"] as const satisfies readonly KeyAction[];
export const KEY_ACTION_LABELS: Record<KeyAction, string> = {
  issued: "Handed out",
  returned: "Returned",
  lost: "Lost",
  replaced: "Replaced",
};

export const METER_TYPES = ["electric", "water"] as const satisfies readonly MeterType[];
export const METER_TYPE_LABELS: Record<MeterType, string> = { electric: "Electricity", water: "Water" };
export const METER_UNITS: Record<MeterType, string> = { electric: "kWh", water: "cu m" };

export type KeyState = { label: string; state: "out" | "in" | "lost"; holder: string; leaseId: string | null; at: string };

/** Where each key is now, from its log (newest row per label wins). */
export function keyStates(log: readonly Pick<KeyLogRow, "seq" | "key_label" | "action" | "to_whom" | "lease_id" | "occurred_at">[]): KeyState[] {
  const latest = new Map<string, (typeof log)[number]>();
  for (const row of log) {
    const key = row.key_label.trim().toLowerCase();
    const seen = latest.get(key);
    if (!seen || row.seq > seen.seq) latest.set(key, row);
  }
  return [...latest.values()]
    .map((row) => ({
      label: row.key_label,
      state: row.action === "issued" ? ("out" as const) : row.action === "lost" ? ("lost" as const) : ("in" as const),
      holder: row.action === "issued" ? row.to_whom : "",
      leaseId: row.action === "issued" ? row.lease_id : null,
      at: row.occurred_at,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
