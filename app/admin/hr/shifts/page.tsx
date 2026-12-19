import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatMinutes } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { saveHrSettingsAction, saveShiftAction } from "@/lib/hr/attendance-actions";
import { formatShiftTimes, shiftMinutes } from "@/lib/hr/time";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Shifts and settings" };

const SHIFT_FIELDS: FormField[] = [
  { name: "name", label: "Name", kind: "text", maxLength: 80 },
  { name: "active", label: "In use", kind: "select", options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No: keep it for the record only" }] },
  { name: "start_time", label: "Starts", kind: "time" },
  { name: "end_time", label: "Ends", kind: "time", hint: "A time that is not after the start means the next day (a night shift)." },
  { name: "break_minutes", label: "Break (minutes)", kind: "number", hint: "Not counted as time worked." },
];

/** Rule 57: a shift has a start, an end and a break. */
async function Shifts() {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  const [{ data: shifts, error }, { data: settings }] = await Promise.all([
    supabase.from("shifts").select("*").order("active", { ascending: false }).order("start_time"),
    supabase.from("hr_settings").select("key, value"),
  ]);
  if (error || !shifts) return <Notice tone="error">The shifts could not be loaded. Reload the page to try again.</Notice>;
  const setting = new Map((settings ?? []).map((row) => [row.key, row.value]));
  const grace = typeof setting.get("late_grace_minutes") === "number" ? (setting.get("late_grace_minutes") as number) : 0;
  const location = setting.get("record_location") === true;

  return (
    <div className="space-y-6">
      {powers.hr ? (
        <Fold title="Add a shift">
          <FieldsForm action={saveShiftAction} fields={SHIFT_FIELDS} values={{ active: "yes", break_minutes: "60" }} submitLabel="Add shift" idPrefix="shift-new" />
        </Fold>
      ) : null}
      {shifts.length === 0 ? (
        <EmptyState title="No shift yet">{powers.hr ? "Add the shifts people work, then assign them under Schedules." : "HR has not added a shift yet."}</EmptyState>
      ) : (
        <ul className="space-y-3">
          {shifts.map((shift) => (
            <li key={shift.id}>
              <Card className="space-y-2">
                <h2 className="break-words font-medium">
                  {shift.name}
                  {shift.active ? null : <span className="ml-2 text-sm font-normal text-muted">Not in use</span>}
                </h2>
                <p className="text-sm text-muted">
                  {formatShiftTimes(shift.start_time, shift.end_time)} · break {formatMinutes(shift.break_minutes)} · {formatMinutes(shiftMinutes(shift.start_time, shift.end_time, shift.break_minutes))} of work
                </p>
                {powers.hr ? (
                  <Fold title="Change this shift">
                    <p className="mb-3 text-sm">Days already scheduled keep the times they had. To move them, assign the shift again under Schedules.</p>
                    <FieldsForm
                      action={saveShiftAction}
                      fields={SHIFT_FIELDS}
                      values={{ name: shift.name, active: shift.active ? "yes" : "no", start_time: shift.start_time.slice(0, 5), end_time: shift.end_time.slice(0, 5), break_minutes: String(shift.break_minutes) }}
                      hidden={{ shift_id: shift.id }}
                      submitLabel="Save"
                      idPrefix={`shift-${shift.id}`}
                      kind="secondary"
                    />
                  </Fold>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Card className="space-y-3">
        <h2 className="font-medium">Attendance settings</h2>
        {powers.hr ? (
          <FieldsForm
            action={saveHrSettingsAction}
            fields={[
              { name: "late_grace_minutes", label: "Grace time (minutes)", kind: "number", hint: "Arriving this many minutes after the shift starts, or fewer, is not counted as late. Later than that is counted in full." },
              { name: "record_location", label: "Keep the location of a clock-in", kind: "select", options: [{ value: "yes", label: "Yes, when the browser gives one" }, { value: "no", label: "No" }] },
            ]}
            values={{ late_grace_minutes: String(grace), record_location: location ? "yes" : "no" }}
            submitLabel="Save settings"
            idPrefix="hr-settings"
            kind="secondary"
          />
        ) : (
          <p className="text-sm">
            Grace time: {formatMinutes(grace)}. Location of a clock-in: {location ? "kept when the browser gives one" : "not kept"}.
          </p>
        )}
      </Card>
    </div>
  );
}

export default function ShiftsPage() {
  return (
    <>
      <PageHeading title="Shifts and settings" lead="A shift has a start, an end and a break. Late and undertime minutes are worked out from it." />
      <Suspense fallback={<Loading label="Loading the shifts…" />}>
        <Shifts />
      </Suspense>
    </>
  );
}
