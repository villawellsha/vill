import type { TicketStatus } from "@/lib/supabase/database.types";

/** SPEC §6. The list matches supabase/migrations/0020_maintenance.sql. */

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "Being worked on",
  resolved: "Resolved",
  cancelled: "Cancelled",
};

export const ticketIsOpen = (status: TicketStatus) => status === "open" || status === "in_progress";

/** 12 → "T-0012". The number comes from the database. */
export function formatTicketNumber(number: number | bigint): string {
  return `T-${String(number).padStart(4, "0")}`;
}
