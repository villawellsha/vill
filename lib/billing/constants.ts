import type { ChargeRow, LedgerEntryRow, PaymentMethod, PaymentRow, PaymentStatus } from "@/lib/supabase/database.types";

/** SPEC §5.5. The lists match supabase/migrations/0014_billing.sql. */

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  gateway: "Paid online",
  cash: "Cash",
  bank: "Bank transfer",
  ewallet: "E-wallet",
  deposit: "From the security deposit",
};

/** Rule 30: what staff may enter by hand. */
export const OFFLINE_METHODS = ["cash", "bank", "ewallet"] as const satisfies readonly PaymentMethod[];

/** What a tenant can send themselves and show a proof for. Cash is handed to the office, which records it. */
export const PROOF_METHODS = ["bank", "ewallet"] as const satisfies readonly PaymentMethod[];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending_review: "Waiting for review",
  confirmed: "Confirmed",
  rejected: "Rejected",
};

export const LEDGER_TYPE_LABELS: Record<LedgerEntryRow["type"], string> = {
  payment: "Payment",
  refund: "Refund",
  deposit_received: "Deposit received",
  deposit_deduction: "Deposit deduction",
  deposit_refund: "Deposit refund",
  void: "Void",
};

export const LEDGER_DIRECTION_LABELS: Record<LedgerEntryRow["direction"], string> = {
  in: "Money in",
  out: "Money out",
  none: "No cash moved",
};

/** 123 → "R-000123". The number itself comes from the database sequence (rule 38). */
export function formatReceiptNumber(number: number | bigint): string {
  return `R-${String(number).padStart(6, "0")}`;
}

/** What is still to pay on one charge. Void charges owe nothing. */
export function chargeBalance(charge: Pick<ChargeRow, "amount_centavos" | "paid_centavos" | "status">): number {
  return charge.status === "void" ? 0 : Math.max(0, charge.amount_centavos - charge.paid_centavos);
}

/** What is still to pay across charges: whole centavos, void charges left out. */
export function chargesOutstanding(charges: readonly Pick<ChargeRow, "amount_centavos" | "paid_centavos" | "status">[]): number {
  return charges.reduce((sum, charge) => sum + chargeBalance(charge), 0);
}

/** What a confirmed payment has that is neither applied to a charge nor refunded. */
export function paymentUnapplied(payment: Pick<PaymentRow, "amount_centavos" | "applied_centavos" | "refunded_centavos" | "status">): number {
  if (payment.status !== "confirmed") return 0;
  return Math.max(0, payment.amount_centavos - payment.applied_centavos - payment.refunded_centavos);
}

/** True when the due date has passed and something is still owed. `today` is the Manila date. */
export function isOverdue(charge: Pick<ChargeRow, "due_date" | "status">, today: string): boolean {
  return (charge.status === "unpaid" || charge.status === "partial") && charge.due_date < today;
}
