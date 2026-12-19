import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { correctionLine, REQUEST_STATUS } from "@/components/hr/request-list";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime, formatManilaDay, formatMinutes } from "@/lib/dates";
import { decideCorrectionAction, decideOvertimeAction } from "@/lib/hr/attendance-actions";
import { createClient } from "@/lib/supabase/server";
import type { AttendanceCorrectionRow, OvertimeRequestRow } from "@/lib/supabase/database.types";

export const metadata: Metadata = { title: "Corrections and overtime" };

type Action = typeof decideCorrectionAction;

const DECISION_FIELDS = [
  { name: "decision", label: "Decision", kind: "select" as const, options: [{ value: "approve", label: "Approve" }, { value: "decline", label: "Decline" }] },
  { name: "note", label: "Note (needed when declining)", kind: "text" as const, maxLength: 500 },
];

function Request({ row, who, mine, action }: { row: AttendanceCorrectionRow | OvertimeRequestRow; who: string; mine: boolean; action: Action }) {
  return (
    <Card className="space-y-2">
      <h3 className="break-words font-medium">{who}</h3>
      <p className="text-sm">
        {formatManilaDay(row.work_date)} · {"minutes" in row ? `${formatMinutes(row.minutes)} of overtime` : correctionLine(row)}
      </p>
      <p className="break-words text-sm text-muted">{row.reason}</p>
      <p className="text-sm text-muted">Asked {formatManilaDateTime(row.created_at)}</p>
      {mine ? (
        <p className="text-sm">This one is yours. Someone else decides it.</p>
      ) : (
        <FieldsForm action={action} fields={DECISION_FIELDS} values={{ decision: "approve" }} hidden={{ request_id: row.id }} submitLabel="Decide" idPrefix={`decide-${row.id}`} kind="secondary" />
      )}
    </Card>
  );
}

/** Rules 60 and 62. The database shows only the requests this person may see, and refuses a decision they may not make. */
async function Requests() {
  const viewer = await requireAccess("/admin/hr");
  const supabase = await createClient();
  const [{ data: corrections, error }, { data: overtime }, { data: employees }, { data: mine }, { data: decided }] = await Promise.all([
    supabase.from("attendance_corrections").select("*").eq("status", "pending").order("created_at").limit(200),
    supabase.from("overtime_requests").select("*").eq("status", "pending").order("created_at").limit(200),
    supabase.from("employees").select("id, full_name").limit(1000),
    supabase.rpc("my_employee_record"),
    supabase.from("overtime_requests").select("*").neq("status", "pending").order("decided_at", { ascending: false }).limit(10),
  ]);
  if (error || !corrections || !overtime) return <Notice tone="error">The requests could not be loaded. Reload the page to try again.</Notice>;
  const name = new Map((employees ?? []).map((employee) => [employee.id, employee.full_name]));
  const who = (id: string) => name.get(id) ?? "An employee";
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="font-medium">Attendance corrections ({corrections.length})</h2>
        {corrections.length === 0 ? (
          <EmptyState title="None waiting" />
        ) : (
          corrections.map((row) => <Request key={row.id} row={row} who={who(row.employee_id)} mine={viewer.role !== "admin" && row.employee_id === mine?.id} action={decideCorrectionAction} />)
        )}
      </section>
      <section className="space-y-3">
        <h2 className="font-medium">Overtime ({overtime.length})</h2>
        {overtime.length === 0 ? (
          <EmptyState title="None waiting" />
        ) : (
          overtime.map((row) => <Request key={row.id} row={row} who={who(row.employee_id)} mine={viewer.role !== "admin" && row.employee_id === mine?.id} action={decideOvertimeAction} />)
        )}
      </section>
      {(decided ?? []).length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-medium">Overtime decided lately</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper text-sm">
            {(decided ?? []).map((row) => (
              <li key={row.id} className="px-4 py-2">
                <span className="break-words">{who(row.employee_id)}</span> · {formatManilaDay(row.work_date)} · {formatMinutes(row.minutes)} · {REQUEST_STATUS[row.status]}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export default function RequestsPage() {
  return (
    <>
      <PageHeading title="Corrections and overtime" lead="Waiting for a decision. Nobody decides their own." />
      <Suspense fallback={<Loading label="Loading the requests…" />}>
        <Requests />
      </Suspense>
    </>
  );
}
