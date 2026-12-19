import { formatManilaDay } from "@/lib/dates";
import type { LeaveRequestRow, LeaveStatus } from "@/lib/supabase/database.types";

export const LEAVE_STATUS: Record<LeaveStatus, string> = { pending: "Waiting for a decision", approved: "Approved", declined: "Declined", cancelled: "Cancelled" };

export function leaveDates(row: Pick<LeaveRequestRow, "start_date" | "end_date" | "leave_dates">): string {
  const days = row.leave_dates.length;
  const range = row.start_date === row.end_date ? formatManilaDay(row.start_date) : `${formatManilaDay(row.start_date)} to ${formatManilaDay(row.end_date)}`;
  return `${range} · ${days} work day${days === 1 ? "" : "s"}`;
}

export function days(count: number): string {
  return `${count} day${Math.abs(count) === 1 ? "" : "s"}`;
}
