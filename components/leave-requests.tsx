import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, type Tone } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, Td, Th } from "@/components/ui/table";
import { approveAction, cancelAction, denyAction } from "@/app/(app)/leave/actions";
import { formatDateShort } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { fullName } from "@/lib/format";
import { attendanceConflictsForOpen, type LeaveRequestRow } from "@/lib/leave";

const TONES: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Pending", tone: "amber" },
  approved: { label: "Approved", tone: "blue" },
  denied: { label: "Denied", tone: "red" },
  cancelled: { label: "Cancelled", tone: "grey" },
};

export function LeaveStatusBadge({ status }: { status: string }) {
  const s = TONES[status] ?? { label: status, tone: "grey" as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** The requests table with approve, deny and cancel controls. */
export async function LeaveRequestsTable({ requests, showEmployee = true }: { requests: LeaveRequestRow[]; showEmployee?: boolean }) {
  // Dates in each open request that already have attendance, looked up once before rendering.
  const conflictsOf = requests.some((r) => r.status === "pending" || r.status === "approved") ? await attendanceConflictsForOpen(await getDb()) : new Map<number, string[]>();
  return (
    <Table>
      <thead>
        <tr>
          {showEmployee && <Th sticky>Employee</Th>}
          <Th sticky={!showEmployee}>Dates</Th>
          <Th>Type</Th>
          <Th>Days</Th>
          <Th>Reason</Th>
          <Th>Status</Th>
          <Th>Action</Th>
        </tr>
      </thead>
      <tbody>
        {requests.map((r) => {
          const conflicts = r.status === "pending" || r.status === "approved" ? (conflictsOf.get(r.id) ?? []) : [];
          const who = `${r.first_name} ${r.last_name}`;
          return (
            <tr key={r.id} id={`request-${r.id}`} className="align-top target:bg-accent">
              {showEmployee && (
                <Td sticky>
                  <Link href={`/employees/${r.employee_id}?tab=leave`} className="text-primary underline underline-offset-4">
                    {fullName(r)}
                  </Link>
                </Td>
              )}
              <Td sticky={!showEmployee} className="tabular whitespace-nowrap">
                {formatDateShort(r.date_from)}
                {r.date_to !== r.date_from && <> to {formatDateShort(r.date_to)}</>}
              </Td>
              <Td className="whitespace-nowrap">
                {r.type_name}
                {!r.paid && <span className="block text-xs text-muted-foreground">Unpaid</span>}
              </Td>
              <Td className="tabular">{r.days}</Td>
              <Td className="min-w-48 max-w-xs">
                {r.reason}
                {r.decision_note && <span className="mt-1 block text-xs text-muted-foreground">Note: {r.decision_note}</span>}
                {conflicts.length > 0 && (
                  <span className="mt-1 block rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">
                    <strong>Check:</strong> attendance is already recorded on {conflicts.map(formatDateShort).join(", ")}. Those days stay Present, and still
                    count against the balance.
                  </span>
                )}
              </Td>
              <Td>
                <LeaveStatusBadge status={r.status} />
              </Td>
              <Td className="min-w-56">
                {r.status === "pending" && (
                  <div className="space-y-2">
                    <ActionForm
                      action={approveAction.bind(null, r.id)}
                      confirm={conflicts.length > 0 ? `Attendance is already recorded on ${conflicts.join(", ")}. Approve anyway?` : undefined}
                    >
                      <SubmitButton size="sm" pendingText="Approving…" aria-label={`Approve leave for ${who}`}>
                        Approve
                      </SubmitButton>
                    </ActionForm>
                    <ActionForm action={denyAction.bind(null, r.id)} className="flex flex-wrap items-center gap-2">
                      <Input name="note" aria-label={`Note for denying leave for ${who}`} placeholder="Note (optional)" maxLength={300} className="h-9 w-36" />
                      <SubmitButton size="sm" variant="outline" pendingText="Denying…" aria-label={`Deny leave for ${who}`}>
                        Deny
                      </SubmitButton>
                    </ActionForm>
                  </div>
                )}
                {r.status === "approved" && (
                  <ActionForm action={cancelAction.bind(null, r.id)} confirm={`Cancel this approved leave for ${who}? The ${r.days} day(s) go back to the balance.`}>
                    <SubmitButton size="sm" variant="outline" pendingText="Cancelling…" aria-label={`Cancel approved leave for ${who}`}>
                      Cancel leave
                    </SubmitButton>
                  </ActionForm>
                )}
              </Td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
