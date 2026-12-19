import type { OrderStatus, RefundRow, RefundStatus } from "@/lib/supabase/database.types";

/** SPEC §5.5. The lists match supabase/migrations/0016_orders_gateway.sql. */

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "Waiting for payment",
  paid: "Paid",
  expired: "Expired, not paid",
  cancelled: "Cancelled, not paid",
  refunded: "Refunded",
};

export const REFUND_STATUS_LABELS: Record<RefundStatus, string> = {
  pending: "On its way",
  succeeded: "Refunded",
  failed: "Did not go through",
};

export const REFUND_CHANNEL_LABELS: Record<RefundRow["channel"], string> = {
  gateway: "Back to the card or wallet that paid",
  offline: "Handed back by our office",
};

/** What the server calls each webhook result (rentals.webhook_record). */
export const WEBHOOK_RESULT_LABELS: Record<string, string> = {
  paid: "Payment counted",
  late_refunded: "Arrived after the checkout closed; refund opened",
  duplicate_payment: "Payment already counted",
  unknown_order: "No order matches",
  amount_mismatch: "Amount does not match the order: check by hand",
  refund_succeeded: "Refund succeeded",
  refund_failed: "Refund failed",
  refund_already_succeeded: "Refund already settled",
  refund_already_failed: "Refund already settled",
  unknown_refund: "No refund matches",
  ignored: "Not used",
};

/** A gateway refund that was sent but never got an id back: a person must look at the gateway before anything else is done. */
export function refundNeedsChecking(refund: Pick<RefundRow, "status" | "channel" | "sent_at" | "gateway_refund_id">): boolean {
  return refund.status === "pending" && refund.channel === "gateway" && refund.sent_at !== null && refund.gateway_refund_id === null;
}
