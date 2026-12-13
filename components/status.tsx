import { Badge, type Tone } from "@/components/ui/badge";
import type { DayInfo } from "@/lib/attendance";
import { formatMins } from "@/lib/format";

const EMPLOYMENT: Record<string, { label: string; tone: Tone }> = {
  regular: { label: "Regular", tone: "green" },
  probationary: { label: "Probationary", tone: "amber" },
  resigned: { label: "Resigned", tone: "grey" },
};

export function EmploymentBadge({ status }: { status: string }) {
  const s = EMPLOYMENT[status] ?? { label: status, tone: "grey" as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}


/** Status in words plus colour, never colour alone. */
export function DayStatusBadges({ day, compact = false }: { day: DayInfo; compact?: boolean }) {
  switch (day.status) {
    case "present":
      return (
        <span className="inline-flex flex-wrap gap-1">
          {day.late_mins === 0 && !day.undertime_mins && !day.incomplete && <Badge tone="green">Present</Badge>}
          {(day.late_mins > 0 || Boolean(day.undertime_mins) || day.incomplete) && !compact && <Badge tone="green">Present</Badge>}
          {day.late_mins > 0 && <Badge tone="amber">Late {formatMins(day.late_mins)}</Badge>}
          {Boolean(day.undertime_mins) && <Badge tone="amber">Undertime {formatMins(day.undertime_mins)}</Badge>}
          {day.incomplete && <Badge tone="amber">No time-out</Badge>}
          {!day.workDay && <Badge tone="grey">{day.holidayName ? "Holiday work" : "Rest-day work"}</Badge>}
        </span>
      );
    case "on_leave":
      return <Badge tone="blue">On leave{day.leaveType && !compact ? `: ${day.leaveType}` : ""}</Badge>;
    case "holiday":
      return <Badge tone="grey">Holiday{day.holidayName && !compact ? `: ${day.holidayName}` : ""}</Badge>;
    case "rest_day":
      return <Badge tone="grey">Rest day</Badge>;
    case "absent":
      return <Badge tone="red">Absent</Badge>;
    case "no_record":
      return <Badge tone="outline">No record yet</Badge>;
    default:
      return null;
  }
}
