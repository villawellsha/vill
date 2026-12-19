import { EmptyState } from "@/components/ui";
import { formatManilaDay, formatManilaTime, formatMinutes, weekdayOf } from "@/lib/dates";
import type { AttendanceDay } from "@/lib/supabase/database.types";

const HOLIDAY = { regular: "Regular holiday", special: "Special day" } as const;

/** What one day came to, in words. Every figure is computed by the database (rule 61); nothing here is typed. */
function facts(day: AttendanceDay): string[] {
  const parts: string[] = [];
  if (day.holiday_kind) parts.push(HOLIDAY[day.holiday_kind]);
  if (day.on_leave) parts.push(day.leave_paid ? "On paid leave" : "On unpaid leave");
  if (day.scheduled && day.shift_start && day.shift_end) parts.push(`Shift ${formatManilaTime(day.shift_start)} to ${formatManilaTime(day.shift_end)}`);
  else parts.push("Day off");
  if (day.time_in) parts.push(`In ${formatManilaTime(day.time_in)}`);
  if (day.time_out) parts.push(`Out ${formatManilaTime(day.time_out)}`);
  else if (day.time_in) parts.push("Not clocked out");
  if (day.absent) parts.push("Absent");
  if (day.regular_minutes > 0) parts.push(`Worked ${formatMinutes(day.regular_minutes)}`);
  if (day.late_minutes > 0) parts.push(`Late ${formatMinutes(day.late_minutes)}`);
  if (day.undertime_minutes > 0) parts.push(`Undertime ${formatMinutes(day.undertime_minutes)}`);
  if (day.overtime_minutes > 0) parts.push(`Overtime ${formatMinutes(day.overtime_minutes)} (approved)`);
  if (day.extra_minutes > day.overtime_minutes) parts.push(`Extra time ${formatMinutes(day.extra_minutes - day.overtime_minutes)}, not counted`);
  return parts;
}

/** Days with nothing to say (a day off with no attendance) are left out. */
export function AttendanceDays({ days, empty }: { days: AttendanceDay[]; empty: string }) {
  const shown = days.filter((day) => day.scheduled || day.time_in || day.on_leave || day.approved_overtime_minutes > 0).reverse();
  if (shown.length === 0) return <EmptyState title="Nothing in these dates">{empty}</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {shown.map((day) => (
        <li key={day.work_date} className="px-4 py-3 text-sm">
          <p className="font-medium">
            {weekdayOf(day.work_date)}, {formatManilaDay(day.work_date)}
          </p>
          <p className={`break-words ${day.absent ? "text-danger" : "text-muted"}`}>{facts(day).join(" · ")}</p>
        </li>
      ))}
    </ul>
  );
}

export function attendanceTotals(days: AttendanceDay[]) {
  return days.reduce(
    (sum, day) => ({
      worked: sum.worked + (day.complete ? 1 : 0),
      regular: sum.regular + day.regular_minutes,
      late: sum.late + day.late_minutes,
      undertime: sum.undertime + day.undertime_minutes,
      overtime: sum.overtime + day.overtime_minutes,
      absences: sum.absences + (day.absent ? 1 : 0),
    }),
    { worked: 0, regular: 0, late: 0, undertime: 0, overtime: 0, absences: 0 },
  );
}

export function AttendanceTotals({ days }: { days: AttendanceDay[] }) {
  const total = attendanceTotals(days);
  const cells: [string, string][] = [
    ["Days worked", String(total.worked)],
    ["Hours worked", formatMinutes(total.regular)],
    ["Late", formatMinutes(total.late)],
    ["Undertime", formatMinutes(total.undertime)],
    ["Overtime counted", formatMinutes(total.overtime)],
    ["Absences", String(total.absences)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      {cells.map(([label, value]) => (
        <div key={label} className="rounded-lg border border-line bg-paper px-3 py-2">
          <dt className="text-muted">{label}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
