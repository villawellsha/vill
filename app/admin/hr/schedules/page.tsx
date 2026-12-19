import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { Fold } from "@/components/inventory/crumbs";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { addDays, formatManilaDay, manilaDate, weekdayOf } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { clearScheduleAction, setScheduleAction } from "@/lib/hr/attendance-actions";
import { formatShiftTimes, WEEKDAY_CHECKS } from "@/lib/hr/time";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Schedules" };

const DAYS_SHOWN = 14;

/** Rule 57: one shift for one employee on one date. The row policy shows a supervisor their own team only. */
async function Schedules() {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  const today = manilaDate(new Date());
  const last = addDays(today, DAYS_SHOWN - 1);
  const [{ data: employees, error }, { data: shifts }, { data: schedules }] = await Promise.all([
    supabase.from("employees").select("id, full_name").eq("status", "active").order("full_name").limit(500),
    supabase.from("shifts").select("id, name, active").order("name"),
    supabase.from("schedules").select("employee_id, work_date, shift_id, start_time, end_time").gte("work_date", today).lte("work_date", last).order("work_date").limit(5000),
  ]);
  if (error || !employees) return <Notice tone="error">The schedules could not be loaded. Reload the page to try again.</Notice>;
  const employeeOptions = employees.map((employee) => ({ value: employee.id, label: employee.full_name }));
  const shiftOptions = (shifts ?? []).filter((shift) => shift.active).map((shift) => ({ value: shift.id, label: shift.name }));
  const shiftName = new Map((shifts ?? []).map((shift) => [shift.id, shift.name]));
  const byEmployee = new Map<string, NonNullable<typeof schedules>>();
  for (const row of schedules ?? []) byEmployee.set(row.employee_id, [...(byEmployee.get(row.employee_id) ?? []), row]);

  return (
    <div className="space-y-4">
      {powers.hr ? (
        employeeOptions.length === 0 || shiftOptions.length === 0 ? (
          <Notice>To make a schedule, first add an employee under Employees and a shift under Shifts and settings.</Notice>
        ) : (
          <>
            <Fold title="Assign a shift">
              <FieldsForm
                action={setScheduleAction}
                fields={[
                  { name: "employee_id", label: "Employee", kind: "select", options: employeeOptions },
                  { name: "shift_id", label: "Shift", kind: "select", options: shiftOptions },
                  { name: "from", label: "First date", kind: "date" },
                  { name: "to", label: "Last date", kind: "date", hint: "At most three months after the first." },
                ]}
                values={{ from: today, to: addDays(today, 6), day_1: "on", day_2: "on", day_3: "on", day_4: "on", day_5: "on" }}
                checks={{ legend: "On these days of the week", items: WEEKDAY_CHECKS }}
                submitLabel="Assign"
                idPrefix="schedule-set"
              />
              <p className="mt-3 text-sm text-muted">A date that already has a shift gets the new one. Days you leave unticked are not touched.</p>
            </Fold>
            <Fold title="Clear a schedule (days off)">
              <FieldsForm
                action={clearScheduleAction}
                fields={[
                  { name: "employee_id", label: "Employee", kind: "select", options: employeeOptions },
                  { name: "from", label: "First date", kind: "date" },
                  { name: "to", label: "Last date", kind: "date" },
                ]}
                values={{ from: today, to: today }}
                submitLabel="Clear these dates"
                idPrefix="schedule-clear"
                kind="secondary"
              />
            </Fold>
          </>
        )
      ) : null}

      <h2 className="font-medium">
        {formatManilaDay(today)} to {formatManilaDay(last)}
      </h2>
      {employees.length === 0 ? (
        <EmptyState title="No employee to show">Schedules appear here once HR has added employees.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {employees.map((employee) => {
            const days = byEmployee.get(employee.id) ?? [];
            return (
              <li key={employee.id} className="rounded-lg border border-line bg-paper px-4 py-3 text-sm">
                <p className="break-words font-medium">{employee.full_name}</p>
                {days.length === 0 ? (
                  <p className="text-muted">No shift in these two weeks.</p>
                ) : (
                  <ul className="mt-1 space-y-0.5 text-muted">
                    {days.map((day) => (
                      <li key={day.work_date} className="break-words">
                        {weekdayOf(day.work_date)}, {formatManilaDay(day.work_date)} · {shiftName.get(day.shift_id) ?? "Shift"} · {formatShiftTimes(day.start_time, day.end_time)}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default function SchedulesPage() {
  return (
    <>
      <PageHeading title="Schedules" lead="Who works which shift on which date. A date with no shift is a day off." />
      <Suspense fallback={<Loading label="Loading the schedules…" />}>
        <Schedules />
      </Suspense>
    </>
  );
}
