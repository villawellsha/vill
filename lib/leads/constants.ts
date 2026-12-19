/** SPEC §5.6, rule 51. The lists match the check constraints in supabase/migrations/0011_leads_viewings.sql. */

export const INQUIRY_STATUSES = ["new", "contacted", "viewing", "applied", "won", "lost"] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

export const INQUIRY_STATUS_LABELS: Record<InquiryStatus, string> = {
  new: "New",
  contacted: "Contacted",
  viewing: "Viewing",
  applied: "Applied",
  won: "Won",
  lost: "Lost",
};

export const INQUIRY_SOURCES = ["website", "walk_in", "phone", "social", "referral", "other"] as const;
export type InquirySource = (typeof INQUIRY_SOURCES)[number];

export const INQUIRY_SOURCE_LABELS: Record<InquirySource, string> = {
  website: "Website",
  walk_in: "Walk-in",
  phone: "Phone call",
  social: "Social media",
  referral: "Referral",
  other: "Other",
};

/** The sources staff choose from when they type an inquiry in. `website` is set by the site itself. */
export const STAFF_INQUIRY_SOURCES = INQUIRY_SOURCES.filter((source) => source !== "website");

const ORDER: InquiryStatus[] = ["new", "contacted", "viewing", "applied"];

/**
 * Rule 51, as the choices a staff member is offered. The database trigger
 * (rentals.inquiries_guard) is what enforces it:
 *   - forward only: New, Contacted, Viewing, Applied;
 *   - Lost from any stage but Won, with a reason;
 *   - a lost inquiry reopens as Contacted;
 *   - Won is set by a lease activation, never by hand.
 */
export function nextInquiryStatuses(current: InquiryStatus): InquiryStatus[] {
  if (current === "won") return [];
  if (current === "lost") return ["contacted"];
  return [...ORDER.slice(ORDER.indexOf(current) + 1), "lost"];
}

export const VIEWING_STATUSES = ["booked", "done", "no_show", "cancelled"] as const;
export type ViewingStatus = (typeof VIEWING_STATUSES)[number];

export const VIEWING_STATUS_LABELS: Record<ViewingStatus, string> = {
  booked: "Booked",
  done: "Done",
  no_show: "Did not come",
  cancelled: "Cancelled",
};

export function isInquiryStatus(value: unknown): value is InquiryStatus {
  return typeof value === "string" && (INQUIRY_STATUSES as readonly string[]).includes(value);
}
