import type { InventoryStatus, PropertyKind, RentMode, UnitType } from "@/lib/supabase/database.types";

/** SPEC §5.2. The lists here match the check constraints in supabase/migrations/0008_inventory.sql. */

export const PROPERTY_KINDS = ["residential", "commercial", "mixed"] as const satisfies readonly PropertyKind[];
export const PROPERTY_KIND_LABELS: Record<PropertyKind, string> = {
  residential: "Residential",
  commercial: "Commercial",
  mixed: "Mixed",
};

export const UNIT_TYPES = ["house", "apartment", "room", "commercial"] as const satisfies readonly UnitType[];
export const UNIT_TYPE_LABELS: Record<UnitType, string> = {
  house: "House",
  apartment: "Apartment",
  room: "Room",
  commercial: "Commercial space",
};

export const RENT_MODES = ["whole", "by_bed"] as const satisfies readonly RentMode[];
export const RENT_MODE_LABELS: Record<RentMode, string> = {
  whole: "Rented whole",
  by_bed: "Rented by the bed",
};

/** Rule 2: the seven statuses. */
export const STATUSES = ["draft", "available", "reserved", "occupied", "notice", "maintenance", "inactive"] as const satisfies readonly InventoryStatus[];
export const STATUS_LABELS: Record<InventoryStatus, string> = {
  draft: "Draft",
  available: "Available",
  reserved: "Reserved",
  occupied: "Occupied",
  notice: "On notice",
  maintenance: "Maintenance",
  inactive: "Inactive",
};

/** Rule 5: the statuses staff may set by hand. Rule 3: never `occupied` or `reserved`. */
export const MANUAL_STATUSES = ["draft", "available", "maintenance", "inactive"] as const satisfies readonly InventoryStatus[];

/** What caused a status change (rule 9), in plain words. */
export const STATUS_SOURCE_LABELS: Record<string, string> = {
  created: "Created",
  manual: "Set by hand",
  lease: "Lease",
  reservation: "Reservation",
  derived: "From its beds",
  ticket: "Maintenance ticket",
  system: "System",
};

export function isStatus(value: unknown): value is InventoryStatus {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}
