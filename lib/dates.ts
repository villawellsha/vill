// Manila is UTC+8 all year (no daylight saving), so local time is plain arithmetic.
// Dates are "YYYY-MM-DD", times "HH:MM", date-times "YYYY-MM-DD HH:MM".
// Strings in these forms sort in time order, so they are compared directly.

const OFFSET_MS = 8 * 60 * 60 * 1000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The Manila wall-clock time for an instant, as "YYYY-MM-DD HH:MM". */
export function manilaNow(now: Date = new Date()): string {
  return new Date(now.getTime() + OFFSET_MS).toISOString().slice(0, 16).replace("T", " ");
}

/** "Today" always means the Manila date. */
export function manilaToday(now: Date = new Date()): string {
  return manilaNow(now).slice(0, 10);
}

/** The instant of a Manila local date-time. */
export function manilaToDate(dateTime: string): Date {
  return new Date(Date.parse(dateTime.replace(" ", "T") + ":00Z") - OFFSET_MS);
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(value + "T00:00:00Z");
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

export function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);
}

export function addMinutes(dateTime: string, minutes: number): string {
  const t = Date.parse(dateTime.replace(" ", "T") + ":00Z") + minutes * 60000;
  return new Date(t).toISOString().slice(0, 16).replace("T", " ");
}

export function addMonths(month: string, count: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + count, 1));
  return d.toISOString().slice(0, 7);
}

/** Every date of a month, in order. */
export function monthDates(month: string): string[] {
  const out: string[] = [];
  for (let d = month + "-01"; d.slice(0, 7) === month; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: string): number {
  return new Date(date + "T00:00:00Z").getUTCDay();
}

/** "Sat, 12 Dec 2026" */
export function formatDate(date: string): string {
  const d = new Date(date.slice(0, 10) + "T00:00:00Z");
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "December 2026" */
export function formatMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}

/** "8:00 AM", "2:00 PM", "12:00 NN" (noon, as written in the Philippines), "12:00 MN". */
export function formatTime(time: string): string {
  const [h, m] = time.slice(-5).split(":").map(Number);
  const mm = String(m).padStart(2, "0");
  if (h === 12 && m === 0) return "12:00 NN";
  if (h === 0 && m === 0) return "12:00 MN";
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? "AM" : "PM"}`;
}

/** "Sat, 12 Dec 2026, 8:00 AM" */
export function formatDateTime(dateTime: string): string {
  return `${formatDate(dateTime)}, ${formatTime(dateTime)}`;
}

/** "8:00 AM–2:00 PM", or "2:00 PM–12:00 NN next day". */
export function formatSlotTimes(start: string, end: string, endsNextDay: boolean | number): string {
  return `${formatTime(start)}–${formatTime(end)}${endsNextDay ? " next day" : ""}`;
}

/** A booking's real start and end: "Sat, 12 Dec 2026, 8:00 AM–2:00 PM", or both dates when it runs overnight. */
export function formatSpan(startAt: string, endAt: string): string {
  if (startAt.slice(0, 10) === endAt.slice(0, 10)) return `${formatDate(startAt)}, ${formatTime(startAt)}–${formatTime(endAt)}`;
  return `${formatDateTime(startAt)} to ${formatDateTime(endAt)}`;
}

/** An ISO UTC timestamp shown in Manila time. */
export function formatStamp(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : formatDateTime(manilaNow(new Date(t)));
}
