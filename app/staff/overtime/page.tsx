import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { myRecord, NoRecord } from "@/components/hr/my-record";
import { MyRequests } from "@/components/hr/request-list";
import { Loading, Notice, PageHeading } from "@/components/ui";
import { manilaDate } from "@/lib/dates";
import { requestOvertimeAction } from "@/lib/hr/attendance-actions";

export const metadata: Metadata = { title: "Overtime" };

/** Rule 62: overtime counts only when it is approved. */
async function Overtime() {
  const { supabase, record } = await myRecord();
  if (!record) return <NoRecord />;
  const { data: requests, error } = await supabase.from("overtime_requests").select("*").eq("employee_id", record.id).order("created_at", { ascending: false }).limit(50);
  if (error || !requests) return <Notice tone="error">Your overtime requests could not be loaded. Reload the page to try again.</Notice>;
  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-lg border border-line bg-paper p-4">
        <h2 className="font-medium">Ask for overtime</h2>
        <FieldsForm
          action={requestOvertimeAction}
          fields={[
            { name: "work_date", label: "Date", kind: "date", wide: true },
            { name: "hours", label: "Hours", kind: "number" },
            { name: "minutes", label: "Minutes", kind: "number" },
            { name: "reason", label: "What it is for", kind: "textarea", maxLength: 500, wide: true },
          ]}
          values={{ work_date: manilaDate(new Date()), hours: "1", minutes: "0" }}
          submitLabel="Send for approval"
          idPrefix="overtime-new"
        />
        <p className="text-sm text-muted">Time worked past your shift does not count as overtime until your supervisor or HR approves it, and it counts only for as long as you actually worked.</p>
      </section>
      <section className="space-y-3">
        <h2 className="font-medium">My requests</h2>
        <MyRequests rows={requests} empty="You have not asked for overtime." />
      </section>
    </div>
  );
}

export default function OvertimePage() {
  return (
    <>
      <PageHeading title="Overtime" />
      <Suspense fallback={<Loading label="Loading your requests…" />}>
        <Overtime />
      </Suspense>
    </>
  );
}
