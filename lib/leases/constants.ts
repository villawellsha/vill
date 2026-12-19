import type { ChargeRow, LeaseRequestRow, LeaseStatus } from "@/lib/supabase/database.types";

/** SPEC §5.3. The lists match supabase/migrations/0009_status.sql and 0013_leasing.sql. */

export const LEASE_STATUSES = ["draft", "active", "ended", "cancelled"] as const satisfies readonly LeaseStatus[];

export const LEASE_STATUS_LABELS: Record<LeaseStatus, string> = {
  draft: "Draft",
  active: "Active",
  ended: "Ended",
  cancelled: "Cancelled",
};

export const CHARGE_TYPE_LABELS: Record<ChargeRow["type"], string> = {
  rent: "Rent",
  deposit: "Security deposit",
  advance: "Advance rent",
  utility: "Utilities",
  late_fee: "Late fee",
  damage: "Damage",
  other: "Other",
};

export const CHARGE_STATUS_LABELS: Record<ChargeRow["status"], string> = {
  unpaid: "Unpaid",
  partial: "Partly paid",
  paid: "Paid",
  void: "Void",
};

export const LEASE_REQUEST_TYPES = ["extension", "early_move_out"] as const satisfies readonly LeaseRequestRow["type"][];

export const LEASE_REQUEST_TYPE_LABELS: Record<LeaseRequestRow["type"], string> = {
  extension: "Extension",
  early_move_out: "Early move-out",
};

export const LEASE_REQUEST_STATUS_LABELS: Record<LeaseRequestRow["status"], string> = {
  pending: "Waiting for an answer",
  approved: "Approved",
  declined: "Declined",
};

/** What was charged: every charge that is not void, whatever has been paid. What is still owed is chargesOutstanding() in lib/billing. */
export function chargesTotal(charges: readonly Pick<ChargeRow, "amount_centavos" | "status">[]): number {
  return charges.reduce((sum, charge) => (charge.status === "void" ? sum : sum + charge.amount_centavos), 0);
}
