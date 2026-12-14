// Section 4.5: the only status changes there are.
import { RuleError } from "./errors";
import type { BookingStatus } from "./types";

export type StatusAction = "verify_first_payment" | "reject_first_payment" | "complete" | "cancel";

const FLOW: Record<BookingStatus, Partial<Record<StatusAction, BookingStatus>>> = {
  pending: { verify_first_payment: "confirmed", reject_first_payment: "cancelled", cancel: "cancelled" },
  confirmed: { complete: "completed", cancel: "cancelled" },
  completed: {},
  cancelled: {},
};

const WORDS: Record<StatusAction, string> = {
  verify_first_payment: "confirmed by verifying its payment",
  reject_first_payment: "cancelled by rejecting its payment",
  complete: "marked completed",
  cancel: "cancelled",
};

/** The status an action leads to. Throws for anything not in the table. */
export function nextStatus(from: BookingStatus, action: StatusAction): BookingStatus {
  const to = FLOW[from]?.[action];
  if (!to) throw new RuleError(`A ${from} booking cannot be ${WORDS[action]}.`);
  return to;
}

export function allowedActions(from: BookingStatus): StatusAction[] {
  return Object.keys(FLOW[from] ?? {}) as StatusAction[];
}

export const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
};
