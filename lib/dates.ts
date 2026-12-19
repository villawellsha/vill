/** Time is stored in UTC and shown in Asia/Manila (SPEC §2). */
export const MANILA = "Asia/Manila";

const dateTime = new Intl.DateTimeFormat("en-PH", {
  timeZone: MANILA,
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "Dec 19, 2026, 7:05 PM" in Manila time. */
export function formatManilaDateTime(value: string | Date): string {
  return dateTime.format(typeof value === "string" ? new Date(value) : value);
}

/** The Manila calendar date, as YYYY-MM-DD. "Today" always means this. */
export function manilaDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: MANILA, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

const day = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });

/** A calendar date (YYYY-MM-DD, already a Manila date) as "Jan 5, 2027". */
export function formatManilaDay(value: string): string {
  const [year, month, date] = value.slice(0, 10).split("-").map(Number);
  if (!year || !month || !date) return value;
  return day.format(new Date(Date.UTC(year, month - 1, date)));
}

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, date] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === date;
}

const time = new Intl.DateTimeFormat("en-PH", { timeZone: MANILA, hour: "numeric", minute: "2-digit" });

/** "7:05 PM" in Manila time. */
export function formatManilaTime(value: string | Date): string {
  return time.format(typeof value === "string" ? new Date(value) : value);
}

/** A calendar date moved by a number of days: ("2026-12-31", 1) is "2027-01-01". */
export function addDays(value: string, days: number): string {
  const [year, month, date] = value.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

const weekday = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", weekday: "short" });

/** "Mon" for a calendar date. */
export function weekdayOf(value: string): string {
  const [year, month, date] = value.slice(0, 10).split("-").map(Number);
  return weekday.format(new Date(Date.UTC(year, month - 1, date)));
}

/** 135 is "2 h 15 min"; 45 is "45 min"; 120 is "2 h". */
export function formatMinutes(minutes: number): string {
  const whole = Math.max(0, Math.trunc(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
