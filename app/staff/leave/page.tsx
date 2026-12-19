import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { days, LEAVE_STATUS, leaveDates } from "@/components/hr/leave";
import { myRecord, NoRecord } from "@/components/hr/my-record";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { manilaDate } from "@/lib/dates";
import { cancelLeaveAction, requestLeaveAction } from "@/lib/hr/leave-actions";

export const metadata: Metadata = { title: "My leave" };

/** Rules 63 to 65: balances come from the ledger; a request is decided by a supervisor or HR. */
async function Leave() {
  const { supabase, record } = await myRecord();
  if (!record) return <NoRecord />;
  const today = manilaDate(new Date());
  const year = Number(today.slice(0, 4));
  const [{ data: types, error }, { data: balances }, { data: requests }] = await Promise.all([
    supabase.from("leave_types").select("*").order("name"),
    supabase.from("leave_balances").select("leave_type_id, year, balance_days").eq("employee_id", record.id).gte("year", year).order("year"),
    supabase.from("leave_requests").select("*").eq("employee_id", record.id).order("start_date", { ascending: false }).limit(50),
  ]);
  if (error || !types) return <Notice tone="error">Your leave could not be loaded. Reload the page to try again.</Notice>;
  const typeName = new Map(types.map((type) => [type.id, type]));
  const open = types.filter((type) => type.active);
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="font-medium">Balances</h2>
        {(balances ?? []).length === 0 ? (
          <EmptyState title="No balance yet">HR grants the yearly allowance. Ask HR if you expected one.</EmptyState>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper text-sm">
            {(balances ?? []).map((row) => {
              const type = typeName.get(row.leave_type_id);
              return (
                <li key={`${row.leave_type_id}-${row.year}`} className="flex flex-wrap justify-between gap-x-4 px-4 py-2">
                  <span className="break-words">
                    {type?.name ?? "Leave"} · {row.year}
                    {type && !type.is_paid ? " · unpaid" : ""}
                  </span>
                  <span className="font-medium tabular-nums">{type && !type.is_paid ? `${days(-row.balance_days)} taken` : `${days(row.balance_days)} left`}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3 rounded-lg border border-line bg-paper p-4">
        <h2 className="font-medium">Ask for leave</h2>
        {open.length === 0 ? (
          <p className="text-sm">HR has not set up any kind of leave yet.</p>
        ) : (
          <>
            <FieldsForm
              action={requestLeaveAction}
              fields={[
                { name: "leave_type_id", label: "Kind of leave", kind: "select", options: open.map((type) => ({ value: type.id, label: `${type.name}${type.is_paid ? "" : " (unpaid)"}` })), wide: true },
                { name: "start_date", label: "First day", kind: "date" },
                { name: "end_date", label: "Last day", kind: "date" },
                { name: "reason", label: "Reason (optional)", kind: "textarea", maxLength: 500, wide: true, hint: "Seen by your supervisor, HR and payroll." },
              ]}
              values={{ start_date: today, end_date: today }}
              submitLabel="Send for approval"
              idPrefix="leave-new"
            />
            <p className="text-sm text-muted">Only the days you are scheduled to work inside those dates are counted. Days off cost nothing.</p>
          </>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">My requests</h2>
        {(requests ?? []).length === 0 ? (
          <EmptyState title="None yet">You have not asked for leave.</EmptyState>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {(requests ?? []).map((row) => (
              <li key={row.id} className="space-y-1 px-4 py-3 text-sm">
                <p className="break-words font-medium">{typeName.get(row.leave_type_id)?.name ?? "Leave"}</p>
                <p>{leaveDates(row)}</p>
                <p className={row.status === "declined" ? "text-danger" : row.status === "approved" ? "text-ok" : "text-muted"}>
                  {LEAVE_STATUS[row.status]}
                  {row.decision_note ? `: ${row.decision_note}` : ""}
                </p>
                {row.status === "pending" ? (
                  <ActionButton action={cancelLeaveAction} hidden={{ request_id: row.id }} confirm="Withdraw this leave request?">
                    Withdraw
                  </ActionButton>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function MyLeavePage() {
  return (
    <>
      <PageHeading title="My leave" />
      <Suspense fallback={<Loading label="Loading your leave…" />}>
        <Leave />
      </Suspense>
    </>
  );
}
