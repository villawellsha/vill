import type { Metadata } from "next";
import { Suspense } from "react";
import { myRecord, NoRecord } from "@/components/hr/my-record";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { addDays, formatManilaDay, formatMinutes, manilaDate, weekdayOf } from "@/lib/dates";
import { formatShiftTimes } from "@/lib/hr/time";

export const metadata: Metadata = { title: "My schedule" };

async function Schedule() {
  const { supabase, record } = await myRecord();
  if (!record) return <NoRecord />;
  const today = manilaDate(new Date());
  const last = addDays(today, 27);
  const [{ data: days, error }, { data: shifts }, { data: holidays }] = await Promise.all([
    supabase.from("schedules").select("work_date, shift_id, start_time, end_time, break_minutes").eq("employee_id", record.id).gte("work_date", today).lte("work_date", last).order("work_date"),
    supabase.from("shifts").select("id, name"),
    supabase.from("holidays").select("holiday_date, name").gte("holiday_date", today).lte("holiday_date", last),
  ]);
  if (error || !days) return <Notice tone="error">Your schedule could not be loaded. Reload the page to try again.</Notice>;
  if (days.length === 0) return <EmptyState title="No shift in the next four weeks">Your supervisor or HR sets the schedule. A date with no shift is a day off.</EmptyState>;
  const shiftName = new Map((shifts ?? []).map((shift) => [shift.id, shift.name]));
  const holiday = new Map((holidays ?? []).map((row) => [row.holiday_date, row.name]));
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {days.map((day) => (
        <li key={day.work_date} className="px-4 py-3 text-sm">
          <p className="font-medium">
            {weekdayOf(day.work_date)}, {formatManilaDay(day.work_date)}
            {day.work_date === today ? " (today)" : ""}
          </p>
          <p className="break-words text-muted">
            {shiftName.get(day.shift_id) ?? "Shift"} · {formatShiftTimes(day.start_time, day.end_time)} · break {formatMinutes(day.break_minutes)}
            {holiday.has(day.work_date) ? ` · ${holiday.get(day.work_date)}` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default function MySchedulePage() {
  return (
    <>
      <PageHeading title="My schedule" lead="Your shifts for the next four weeks. A date not listed is a day off." />
      <Suspense fallback={<Loading label="Loading your schedule…" />}>
        <Schedule />
      </Suspense>
    </>
  );
}
