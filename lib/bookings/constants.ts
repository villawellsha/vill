import type { ApplicationStatus, BookingEventRow, ReservationStatus } from "@/lib/supabase/database.types";

/** SPEC §5.3 and §5.6. The lists match supabase/migrations/0009_status.sql and 0012_applications_holds.sql. */

export const APPLICATION_STATUSES = ["submitted", "under_review", "approved", "declined", "withdrawn"] as const satisfies readonly ApplicationStatus[];

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  submitted: "Submitted",
  under_review: "Under review",
  approved: "Approved",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

/** What the status means for the person who applied, in plain words. */
export const APPLICATION_STATUS_FOR_APPLICANT: Record<ApplicationStatus, string> = {
  submitted: "We received it. Our staff will review it.",
  under_review: "Our staff are reviewing it.",
  approved: "Approved. Our staff are preparing your lease and will contact you.",
  declined: "Declined.",
  withdrawn: "You withdrew it.",
};

/** Rule 13: an application is open while it is submitted or under review. */
export function isOpenApplication(status: ApplicationStatus): boolean {
  return status === "submitted" || status === "under_review";
}

export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, string> = {
  pending_payment: "Waiting for payment",
  active: "Held",
  converted: "Became a lease",
  expired: "Expired",
  cancelled: "Cancelled",
  declined: "Declined",
};

/** Rule 7: a hold is live while it is waiting for payment or active. */
export function isLiveReservation(status: ReservationStatus): boolean {
  return status === "pending_payment" || status === "active";
}

export const BOOKING_EVENT_LABELS: Record<BookingEventRow["event"], string> = {
  created: "Hold made",
  activated: "Hold confirmed",
  converted: "Became a lease",
  expired: "Hold expired",
  cancelled: "Hold cancelled",
  declined: "Hold declined",
  checked_in: "Checked in",
  note: "Note",
};
