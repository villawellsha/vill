/** "08:00:00" or "08:00" (a time column) as "8:00 AM". */
export function formatClock(value: string): string {
  const [hour, minute] = value.split(":").map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return value;
  const suffix = hour < 12 ? "AM" : "PM";
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/** "8:00 AM to 5:00 PM", with "(next day)" for a night shift. */
export function formatShiftTimes(start: string, end: string): string {
  return `${formatClock(start)} to ${formatClock(end)}${end.slice(0, 5) <= start.slice(0, 5) ? " (next day)" : ""}`;
}

/** Minutes from start to end less the break; the end is the next day when it is not after the start. Mirrors rentals.shift_minutes(). */
export function shiftMinutes(start: string, end: string, breakMinutes: number): number {
  const minutes = (value: string) => {
    const [hour, minute] = value.split(":").map(Number);
    return hour * 60 + minute;
  };
  const span = minutes(end) - minutes(start);
  return span + (span <= 0 ? 1440 : 0) - breakMinutes;
}

export const WEEKDAY_CHECKS = [
  { name: "day_1", label: "Mon" },
  { name: "day_2", label: "Tue" },
  { name: "day_3", label: "Wed" },
  { name: "day_4", label: "Thu" },
  { name: "day_5", label: "Fri" },
  { name: "day_6", label: "Sat" },
  { name: "day_7", label: "Sun" },
] as const;
