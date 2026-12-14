// All dates and times are Asia/Manila wall-clock strings: "YYYY-MM-DD" and
// "YYYY-MM-DDTHH:mm". The Philippines has no DST, so Manila is always UTC+8.
// Every calculation below treats the string as if it were UTC, which keeps the
// server's own timezone out of the math entirely.

const MANILA_OFFSET_MS = 8 * 3600_000;

function toMs(value: string): number {
  const [d, t = "00:00"] = value.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [h, min] = t.split(":").map(Number);
  return Date.UTC(y, m - 1, day, h, min);
}

function fromMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}

/** Current Manila wall-clock time as "YYYY-MM-DDTHH:mm". */
export function nowManila(): string {
  return fromMs(Date.now() + MANILA_OFFSET_MS);
}

export function todayManila(): string {
  return nowManila().slice(0, 10);
}

export function dateOf(dt: string): string {
  return dt.slice(0, 10);
}

export function timeOf(dt: string): string {
  return dt.slice(11, 16);
}

export function addDays(date: string, n: number): string {
  return fromMs(toMs(dateOf(date)) + n * 86_400_000).slice(0, 10);
}

export function addHours(dt: string, hours: number): string {
  return fromMs(toMs(dt) + hours * 3600_000);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(date: string): number {
  return new Date(toMs(dateOf(date))).getUTCDay();
}

export function diffDays(from: string, to: string): number {
  return Math.round((toMs(dateOf(to)) - toMs(dateOf(from))) / 86_400_000);
}

export function hoursBetween(from: string, to: string): number {
  return (toMs(to) - toMs(from)) / 3600_000;
}

export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return fromMs(toMs(value)).slice(0, 10) === value;
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** Every date from `from` up to but not including `to`. */
export function eachDate(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = dateOf(from); d < dateOf(to); d = addDays(d, 1)) out.push(d);
  return out;
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function isValidMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** Weeks (Sunday-first) covering a month; null for days outside the month. */
export function monthGrid(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const next = `${addMonths(month, 1)}-01`;
  const cells: (string | null)[] = Array(weekday(first)).fill(null);
  for (const d of eachDate(first, next)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

const fmt = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", ...opts });

const dateFmt = fmt({ weekday: "short", month: "short", day: "numeric", year: "numeric" });
const shortFmt = fmt({ month: "short", day: "numeric" });
const monthFmt = fmt({ month: "long", year: "numeric" });

export function fmtDate(date: string): string {
  return dateFmt.format(new Date(toMs(dateOf(date))));
}

export function fmtShortDate(date: string): string {
  return shortFmt.format(new Date(toMs(dateOf(date))));
}

export function fmtMonth(month: string): string {
  return monthFmt.format(new Date(toMs(`${month}-01`)));
}

/** "14:00" → "2:00 PM" */
export function fmtTime(time: string): string {
  const [h, m] = time.slice(-5).split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function fmtDateTime(dt: string): string {
  return `${fmtDate(dt)}, ${fmtTime(timeOf(dt))}`;
}

export function fmtWindow(startAt: string, endAt: string): string {
  if (dateOf(startAt) === dateOf(endAt)) {
    return `${fmtDate(startAt)}, ${fmtTime(timeOf(startAt))} – ${fmtTime(timeOf(endAt))}`;
  }
  return `${fmtDateTime(startAt)} – ${fmtDateTime(endAt)}`;
}

export const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
