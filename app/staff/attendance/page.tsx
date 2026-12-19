import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { AttendanceDays, AttendanceTotals } from "@/components/hr/attendance-days";
import { myRecord, NoRecord } from "@/components/hr/my-record";
import { MyRequests } from "@/components/hr/request-list";
import { Fold } from "@/components/inventory/crumbs";
import { Loading, Notice, PageHeading } from "@/components/ui";
import { addDays, formatManilaDay, manilaDate } from "@/lib/dates";
import { requestCorrectionAction } from "@/lib/hr/attendance-actions";

export const metadata: Metadata = { title: "My attendance" };

const DAYS_SHOWN = 31;

/** Rules 60 and 61: the figures come from the schedule and the clock; a wrong time is fixed by an approved correction, never by editing. */
async function Attendance() {
  const { supabase, record } = await myRecord();
  if (!record) return <NoRecord />;
  const today = manilaDate(new Date());
  const from = addDays(today, -(DAYS_SHOWN - 1));
  const [{ data: days, error }, { data: corrections }] = await Promise.all([
    supabase.rpc("attendance_summary", { p_employee_id: record.id, p_from: from, p_to: today }),
    supabase.from("attendance_corrections").select("*").eq("employee_id", record.id).order("created_at", { ascending: false }).limit(30),
  ]);
  if (error || !days) return <Notice tone="error">Your attendance could not be loaded. Reload the page to try again.</Notice>;
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="font-medium">
          {formatManilaDay(from)} to {formatManilaDay(today)}
        </h2>
        <AttendanceTotals days={days} />
        <AttendanceDays days={days} empty="Nothing was scheduled or clocked in these dates." />
      </section>
      <section className="space-y-3">
        <h2 className="font-medium">Corrections</h2>
        <Fold title="Ask for a correction">
          <p className="mb-3 text-sm">Use this when you forgot to clock, or a time is wrong. Your supervisor or HR decides. The times you clocked are kept beside the corrected ones.</p>
          <FieldsForm
            action={requestCorrectionAction}
            fields={[
              { name: "work_date", label: "Date worked", kind: "date" },
              { name: "time_in", label: "Time in", kind: "time" },
              { name: "time_out", label: "Time out", kind: "time", hint: "A time that is not after the time in means the next day." },
              { name: "reason", label: "Why the record is wrong", kind: "textarea", maxLength: 500, wide: true },
            ]}
            values={{ work_date: today }}
            submitLabel="Send for approval"
            idPrefix="correction-new"
          />
        </Fold>
        <MyRequests rows={corrections ?? []} empty="You have not asked for a correction." />
      </section>
    </div>
  );
}

export default function MyAttendancePage() {
  return (
    <>
      <PageHeading title="My attendance" lead="The last 31 days, worked out from your schedule and the clock." />
      <Suspense fallback={<Loading label="Loading your attendance…" />}>
        <Attendance />
      </Suspense>
    </>
  );
}
