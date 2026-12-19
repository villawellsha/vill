import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { AttendanceDays, AttendanceTotals } from "@/components/hr/attendance-days";
import { Fold } from "@/components/inventory/crumbs";
import { buttonClass, EmptyState, inputClass, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { addDays, formatManilaDay, formatManilaTime, isIsoDate, manilaDate } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { requestCorrectionAction } from "@/lib/hr/attendance-actions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Attendance" };

type Search = Promise<{ employee?: string; from?: string; to?: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rule 61: computed from the schedule and the attendance, never typed. The database shows a supervisor their own team only. */
async function Attendance({ searchParams }: { searchParams: Search }) {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const query = await searchParams;
  const supabase = await createClient();
  const today = manilaDate(new Date());
  const to = query.to && isIsoDate(query.to) ? query.to : today;
  const from = query.from && isIsoDate(query.from) ? query.from : addDays(to, -13);
  const employeeId = query.employee && UUID.test(query.employee) ? query.employee : null;

  const [{ data: employees, error }, { data: open }] = await Promise.all([
    supabase.from("employees").select("id, full_name").order("full_name").limit(500),
    supabase.from("attendance").select("employee_id, effective_in").is("effective_out", null).limit(500),
  ]);
  if (error || !employees) return <Notice tone="error">The attendance could not be loaded. Reload the page to try again.</Notice>;
  if (employees.length === 0) return <EmptyState title="No employee to show">Attendance appears here once HR has added employees.</EmptyState>;
  const name = new Map(employees.map((employee) => [employee.id, employee.full_name]));
  const chosen = employeeId && name.has(employeeId) ? employeeId : null;
  const summary = chosen ? await supabase.rpc("attendance_summary", { p_employee_id: chosen, p_from: from, p_to: to }) : null;

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="font-medium">Clocked in now</h2>
        {(open ?? []).length === 0 ? (
          <p className="text-sm text-muted">Nobody is clocked in.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper text-sm">
            {(open ?? []).map((row) => (
              <li key={row.employee_id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2">
                <span className="break-words">{name.get(row.employee_id) ?? "An employee"}</span>
                <span className="text-muted">since {formatManilaTime(row.effective_in)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">One employee</h2>
        <form method="get" className="grid gap-3 sm:grid-cols-4 sm:items-end">
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block font-medium">Employee</span>
            <select name="employee" defaultValue={chosen ?? ""} className={inputClass} required>
              <option value="">Choose…</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.full_name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">From</span>
            <input type="date" name="from" defaultValue={from} className={inputClass} required />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">To</span>
            <input type="date" name="to" defaultValue={to} className={inputClass} required />
          </label>
          <button type="submit" className={`${buttonClass("secondary")} sm:col-span-4 sm:justify-self-start`}>
            Show
          </button>
        </form>

        {!chosen ? null : summary?.error || !summary?.data ? (
          <Notice tone="error">Those dates could not be shown. Choose at most three months, with the first date not after the last.</Notice>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">
              <strong className="break-words">{name.get(chosen)}</strong>, {formatManilaDay(from)} to {formatManilaDay(to)}
            </p>
            <AttendanceTotals days={summary.data} />
            <AttendanceDays days={summary.data} empty="Nothing was scheduled or clocked in these dates." />
            {powers.hr ? (
              <Fold title="File a correction for this employee">
                <p className="mb-3 text-sm">For someone who cannot file their own. It still needs approval, and not by the person it is for.</p>
                <FieldsForm
                  action={requestCorrectionAction}
                  fields={[
                    { name: "work_date", label: "Date worked", kind: "date" },
                    { name: "time_in", label: "Time in", kind: "time" },
                    { name: "time_out", label: "Time out", kind: "time" },
                    { name: "reason", label: "Why the record is wrong", kind: "textarea", maxLength: 500, wide: true },
                  ]}
                  values={{ work_date: to }}
                  hidden={{ employee_id: chosen }}
                  submitLabel="Send for approval"
                  idPrefix="correction-for"
                  kind="secondary"
                />
              </Fold>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}

export default function AttendancePage({ searchParams }: { searchParams: Search }) {
  return (
    <>
      <PageHeading title="Attendance" lead="Worked out from schedules and the clock. A wrong time is fixed by an approved correction; the clocked time is kept." />
      <Suspense fallback={<Loading label="Loading the attendance…" />}>
        <Attendance searchParams={searchParams} />
      </Suspense>
    </>
  );
}
