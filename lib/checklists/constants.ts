import { CONDITION_RANK } from "@/lib/assets/constants";
import type { AssetCondition, DepositTransactionRow, InspectionKind, InspectionRow } from "@/lib/supabase/database.types";

/** SPEC §5.4. The lists match supabase/migrations/0019_checklists_deposits.sql. */

export const INSPECTION_KIND_LABELS: Record<InspectionKind, string> = {
  move_in: "Move-in checklist",
  move_out: "Move-out checklist",
};

export const INSPECTION_STATUS_LABELS: Record<InspectionRow["status"], string> = {
  draft: "Being filled in",
  completed: "Completed",
};

export const DEPOSIT_TYPE_LABELS: Record<DepositTransactionRow["type"], string> = {
  received: "Received",
  deduction: "Deduction",
  refund: "Refund",
};

/** Rule 21: an item got worse when its move-out condition ranks below its move-in condition. No move-in condition counts as Good. */
export function gotWorse(moveIn: AssetCondition | null, moveOut: AssetCondition | null): boolean {
  if (moveOut === null) return false;
  return CONDITION_RANK[moveOut] > CONDITION_RANK[moveIn ?? "good"];
}

/** What is held of a deposit, from its rows. */
export function depositHeld(rows: readonly Pick<DepositTransactionRow, "type" | "amount_centavos">[]): number {
  return rows.reduce((sum, row) => sum + (row.type === "received" ? row.amount_centavos : -row.amount_centavos), 0);
}
