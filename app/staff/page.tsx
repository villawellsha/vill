import type { Metadata } from "next";
import { Suspense } from "react";
import { Facts } from "@/components/inventory/crumbs";
import { myRecord, NoRecord } from "@/components/hr/my-record";
import { ClockButton } from "@/components/hr/clock-card";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { formatManilaDay, formatManilaTime, manilaDate } from "@/lib/dates";
import { clockInAction, clockOutAction } from "@/lib/hr/attendance-actions";
import { formatShiftTimes } from "@/lib/hr/time";
import type { ClockState } from "@/lib/supabase/database.types";

export const metadata: Metadata = { title: "Staff" };

/** Rule 59: one open attendance at a time, the time taken from the server. */
function Clock({ state }: { state: ClockState }) {
  const today = manilaDate(new Date());
  return (
    <Card className="space-y-3">
      <h2 className="font-medium">Clock</h2>
      <p className="text-sm">
        {state.schedule ? `Today's shift: ${state.schedule.shift}, ${formatShiftTimes(state.schedule.start_time, state.schedule.end_time)}.` : "You have no shift scheduled today."}
      </p>
      {!state.active ? (
        <Notice tone="warn">Your employee record is not active, so the clock is closed. Ask HR.</Notice>
      ) : state.open ? (
        <>
          <p className="text-sm">
            You clocked in at <strong>{formatManilaTime(state.open.time_in)}</strong>
            {state.open.work_date === today ? "" : ` on ${formatManilaDay(state.open.work_date)}`}.
          </p>
          <ClockButton action={clockOutAction} label="Clock out" recordLocation={state.record_location} />
        </>
      ) : state.today ? (
        <p className="text-sm">
          Today is recorded: in {formatManilaTime(state.today.time_in)}
          {state.today.time_out ? `, out ${formatManilaTime(state.today.time_out)}` : ""}. If a time is wrong, ask for a correction under My attendance.
        </p>
      ) : (
        <ClockButton action={clockInAction} label="Clock in" recordLocation={state.record_location} />
      )}
    </Card>
  );
}

async function Overview() {
  const { supabase, record } = await myRecord();
  if (!record) return <NoRecord />;
  const { data: clock } = await supabase.rpc("clock_state");
  return (
    <div className="space-y-4">
      {clock ? <Clock state={clock} /> : <Notice tone="error">The clock could not be loaded. Reload the page to try again.</Notice>}
      <Card className="space-y-3">
        <h2 className="font-medium">My record</h2>
        <Facts
          rows={[
            ["Name", record.full_name],
            ["Employee number", record.employee_no],
            ["Position", record.position],
            ["Works at", record.property ?? "No one property"],
            ["Reports to", record.supervisor ?? "Nobody"],
            ["First day", record.hired_on ? formatManilaDay(record.hired_on) : ""],
          ]}
        />
        <p className="text-sm text-muted">If something here is wrong, tell HR. Your private details and pay are kept by HR and payroll and are not shown on this site.</p>
      </Card>
    </div>
  );
}

export default function StaffPage() {
  return (
    <>
      <PageHeading title="Staff self-service" />
      <Suspense fallback={<Loading />}>
        <Overview />
      </Suspense>
    </>
  );
}
