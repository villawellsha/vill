import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { days, LEAVE_STATUS, leaveDates } from "@/components/hr/leave";
import { Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime, manilaDate } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { adjustLeaveAction, cancelLeaveAction, decideLeaveAction, openLeaveYearAction, saveLeaveTypeAction } from "@/lib/hr/leave-actions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Leave" };

const YES_NO = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];

const TYPE_FIELDS: FormField[] = [
  { name: "name", label: "Name", kind: "text", maxLength: 80, wide: true },
  { name: "yearly_allowance_days", label: "Yearly allowance (days)", kind: "number", hint: "0 for a kind with no allowance." },
  { name: "is_paid", label: "Paid", kind: "select", options: YES_NO },
  { name: "carries_over", label: "Unused days carry over", kind: "select", options: YES_NO },
  { name: "active", label: "In use", kind: "select", options: YES_NO },
];

/** Rules 63 to 65. The database shows a supervisor their own team only, and refuses a decision they may not make. */
async function Leave() {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  const year = Number(manilaDate(new Date()).slice(0, 4));
  const [{ data: types, error }, { data: pending }, { data: approved }, { data: employees }, { data: balances }, { data: mine }] = await Promise.all([
    supabase.from("leave_types").select("*").order("name"),
    supabase.from("leave_requests").select("*").eq("status", "pending").order("created_at").limit(200),
    supabase.from("leave_requests").select("*").eq("status", "approved").gte("end_date", manilaDate(new Date())).order("start_date").limit(200),
    supabase.from("employees").select("id, full_name, status").order("full_name").limit(1000),
    supabase.from("leave_balances").select("employee_id, leave_type_id, year, balance_days").gte("year", year).limit(5000),
    supabase.rpc("my_employee_record"),
  ]);
  if (error || !types || !pending) return <Notice tone="error">The leave records could not be loaded. Reload the page to try again.</Notice>;
  const typeOf = new Map(types.map((type) => [type.id, type]));
  const name = new Map((employees ?? []).map((employee) => [employee.id, employee.full_name]));
  const who = (id: string) => name.get(id) ?? "An employee";
  const typeName = (id: string) => typeOf.get(id)?.name ?? "Leave";
  const years = [year - 1, year, year + 1].map((value) => ({ value: String(value), label: String(value) }));
  const employeeOptions = (employees ?? []).map((employee) => ({ value: employee.id, label: employee.full_name }));
  const typeOptions = types.map((type) => ({ value: type.id, label: type.name }));
  const byEmployee = new Map<string, NonNullable<typeof balances>>();
  for (const row of balances ?? []) byEmployee.set(row.employee_id, [...(byEmployee.get(row.employee_id) ?? []), row]);
  const canDecide = powers.hr || powers.supervisor;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h2 className="font-medium">Waiting for a decision ({pending.length})</h2>
        {pending.length === 0 ? (
          <EmptyState title="None waiting" />
        ) : (
          pending.map((row) => (
            <Card key={row.id} className="space-y-2">
              <h3 className="break-words font-medium">{who(row.employee_id)}</h3>
              <p className="text-sm">
                {typeName(row.leave_type_id)} · {leaveDates(row)}
              </p>
              {row.reason ? <p className="break-words text-sm text-muted">{row.reason}</p> : null}
              <p className="text-sm text-muted">Asked {formatManilaDateTime(row.created_at)}</p>
              {!canDecide ? null : viewer.role !== "admin" && row.employee_id === mine?.id ? (
                <p className="text-sm">This one is yours. Someone else decides it.</p>
              ) : (
                <FieldsForm
                  action={decideLeaveAction}
                  fields={[
                    { name: "decision", label: "Decision", kind: "select", options: [{ value: "approve", label: "Approve" }, { value: "decline", label: "Decline" }] },
                    { name: "note", label: "Note (needed when declining)", kind: "text", maxLength: 500 },
                  ]}
                  values={{ decision: "approve" }}
                  hidden={{ request_id: row.id }}
                  submitLabel="Decide"
                  idPrefix={`leave-${row.id}`}
                  kind="secondary"
                />
              )}
            </Card>
          ))
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Approved, not yet over</h2>
        {(approved ?? []).length === 0 ? (
          <p className="text-sm text-muted">No approved leave ahead.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {(approved ?? []).map((row) => (
              <li key={row.id} className="space-y-1 px-4 py-3 text-sm">
                <p className="break-words font-medium">{who(row.employee_id)}</p>
                <p>
                  {typeName(row.leave_type_id)} · {leaveDates(row)} · {LEAVE_STATUS[row.status]}
                </p>
                {canDecide && (viewer.role === "admin" || row.employee_id !== mine?.id) ? (
                  <ActionButton action={cancelLeaveAction} hidden={{ request_id: row.id }} confirm="Cancel this approved leave? Its days go back to the balance.">
                    Cancel this leave
                  </ActionButton>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Balances, {year} onward</h2>
        {powers.hr ? (
          <>
            <Fold title="Open a leave year">
              <p className="mb-3 text-sm">Grants every active employee the yearly allowance of every leave type in use, and carries over what was left of the year before for the types that carry over. Each is written once: run it again after a hire to add only what is missing.</p>
              <FieldsForm action={openLeaveYearAction} fields={[{ name: "year", label: "Year", kind: "select", options: years }]} values={{ year: String(year) }} submitLabel="Open the year" idPrefix="leave-year" kind="secondary" />
            </Fold>
            {employeeOptions.length > 0 && typeOptions.length > 0 ? (
              <Fold title="Add or take away days by hand">
                <FieldsForm
                  action={adjustLeaveAction}
                  fields={[
                    { name: "employee_id", label: "Employee", kind: "select", options: employeeOptions },
                    { name: "leave_type_id", label: "Leave type", kind: "select", options: typeOptions },
                    { name: "year", label: "Year", kind: "select", options: years },
                    { name: "direction", label: "What to do", kind: "select", options: [{ value: "add", label: "Add days" }, { value: "take", label: "Take days away" }] },
                    { name: "days", label: "Days", kind: "number" },
                    { name: "note", label: "Why", kind: "text", maxLength: 300, wide: true },
                  ]}
                  values={{ year: String(year), direction: "add" }}
                  submitLabel="Write to the ledger"
                  idPrefix="leave-adjust"
                  kind="secondary"
                />
              </Fold>
            ) : null}
          </>
        ) : null}
        {byEmployee.size === 0 ? (
          <EmptyState title="No balance yet">{powers.hr ? "Add the leave types below, then open the year." : "HR has not opened the leave year yet."}</EmptyState>
        ) : (
          <ul className="space-y-2">
            {(employees ?? []).filter((employee) => byEmployee.has(employee.id)).map((employee) => (
              <li key={employee.id} className="rounded-lg border border-line bg-paper px-4 py-3 text-sm">
                <p className="break-words font-medium">{employee.full_name}</p>
                <ul className="mt-1 text-muted">
                  {(byEmployee.get(employee.id) ?? []).sort((a, b) => a.year - b.year || typeName(a.leave_type_id).localeCompare(typeName(b.leave_type_id))).map((row) => (
                    <li key={`${row.leave_type_id}-${row.year}`} className="break-words">
                      {typeName(row.leave_type_id)} {row.year}: {typeOf.get(row.leave_type_id)?.is_paid === false ? `${days(-row.balance_days)} taken` : `${days(row.balance_days)} left`}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Leave types</h2>
        {powers.hr ? (
          <Fold title="Add a leave type">
            <FieldsForm action={saveLeaveTypeAction} fields={TYPE_FIELDS} values={{ is_paid: "yes", carries_over: "no", active: "yes" }} submitLabel="Add leave type" idPrefix="leave-type-new" />
          </Fold>
        ) : null}
        {types.length === 0 ? (
          <EmptyState title="No leave type yet">{powers.hr ? "Add the kinds of leave the company gives, with the allowance of each. None ships with the product." : "HR has not added a leave type yet."}</EmptyState>
        ) : (
          <ul className="space-y-3">
            {types.map((type) => (
              <li key={type.id}>
                <Card className="space-y-2">
                  <h3 className="break-words font-medium">
                    {type.name}
                    {type.active ? null : <span className="ml-2 text-sm font-normal text-muted">Not in use</span>}
                  </h3>
                  <p className="text-sm text-muted">
                    {days(type.yearly_allowance_days)} a year · {type.is_paid ? "paid" : "unpaid"} · {type.carries_over ? "unused days carry over" : "unused days do not carry over"}
                  </p>
                  {powers.hr ? (
                    <Fold title="Change this leave type">
                      <FieldsForm
                        action={saveLeaveTypeAction}
                        fields={TYPE_FIELDS}
                        values={{ name: type.name, yearly_allowance_days: String(type.yearly_allowance_days), is_paid: type.is_paid ? "yes" : "no", carries_over: type.carries_over ? "yes" : "no", active: type.active ? "yes" : "no" }}
                        hidden={{ leave_type_id: type.id }}
                        submitLabel="Save"
                        idPrefix={`leave-type-${type.id}`}
                        kind="secondary"
                      />
                    </Fold>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function LeavePage() {
  return (
    <>
      <PageHeading title="Leave" lead="Types, balances and requests. A balance changes only through the leave ledger: a grant, a use, a reversal, a carry-over." />
      <Suspense fallback={<Loading label="Loading the leave records…" />}>
        <Leave />
      </Suspense>
    </>
  );
}
