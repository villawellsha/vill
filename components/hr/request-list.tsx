import { EmptyState } from "@/components/ui";
import { formatManilaDay, formatManilaTime, formatMinutes } from "@/lib/dates";
import type { AttendanceCorrectionRow, OvertimeRequestRow, RequestStatus } from "@/lib/supabase/database.types";

export const REQUEST_STATUS: Record<RequestStatus | "cancelled", string> = { pending: "Waiting for a decision", approved: "Approved", declined: "Declined", cancelled: "Cancelled" };

export function correctionLine(row: AttendanceCorrectionRow): string {
  return `In ${formatManilaTime(row.requested_in)}, out ${formatManilaTime(row.requested_out)}`;
}

/** The employee's own corrections or overtime requests, newest first. */
export function MyRequests({ rows, empty }: { rows: (AttendanceCorrectionRow | OvertimeRequestRow)[]; empty: string }) {
  if (rows.length === 0) return <EmptyState title="None yet">{empty}</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {rows.map((row) => (
        <li key={row.id} className="space-y-0.5 px-4 py-3 text-sm">
          <p className="font-medium">
            {formatManilaDay(row.work_date)} · {"minutes" in row ? formatMinutes(row.minutes) : correctionLine(row)}
          </p>
          <p className="break-words text-muted">{row.reason}</p>
          <p className={row.status === "declined" ? "text-danger" : row.status === "approved" ? "text-ok" : "text-muted"}>
            {REQUEST_STATUS[row.status]}
            {row.decision_note ? `: ${row.decision_note}` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}
