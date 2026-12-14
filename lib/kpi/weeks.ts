// Weeks run Monday to Sunday in Manila time and are named by the Monday's date.
// Dates are "YYYY-MM-DD" strings; months are "YYYY-MM".

export const TZ = "Asia/Manila";

/** The calendar date in Manila at a given instant. */
export function manilaDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The Monday that starts the week a date falls in. Sunday belongs to the week before it. */
export function mondayOf(date: string): string {
  return addDays(date, -((dayOfWeek(date) + 6) % 7));
}

/** The week (its Monday) that is in progress in Manila at a given instant. */
export function weekOfInstant(now: Date = new Date()): string {
  return mondayOf(manilaDate(now));
}

export function isMonday(s: string): boolean {
  return isDate(s) && dayOfWeek(s) === 1;
}

export function assertMonday(week: string): void {
  if (!isDate(week)) throw new Error(`"${week}" is not a date.`);
  if (!isMonday(week)) throw new Error(`${week} is not a Monday. That week starts on Monday ${mondayOf(week)}.`);
}

export function addWeeks(week: string, n: number): string {
  return addDays(week, n * 7);
}

/** `count` consecutive weeks, oldest first, the last one being `week`. */
export function weeksEndingAt(week: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addWeeks(week, i - (count - 1)));
}

/** A week belongs to the month its Monday falls in. */
export function monthOfWeek(week: string): string {
  return week.slice(0, 7);
}

/** Every Monday that falls in a "YYYY-MM" month. */
export function weeksOfMonth(month: string): string[] {
  const out: string[] = [];
  let week = mondayOf(`${month}-01`);
  if (monthOfWeek(week) !== month) week = addWeeks(week, 1);
  for (; monthOfWeek(week) === month; week = addWeeks(week, 1)) out.push(week);
  return out;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const parts = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d };
};

/** "7–13 December 2026", "30 November – 6 December 2026". */
export function weekRangeLabel(week: string): string {
  const a = parts(week);
  const b = parts(addDays(week, 6));
  if (a.y !== b.y) return `${a.d} ${MONTHS[a.m - 1]} ${a.y} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${MONTHS[a.m - 1]} – ${b.d} ${MONTHS[b.m - 1]} ${b.y}`;
  return `${a.d}–${b.d} ${MONTHS[a.m - 1]} ${a.y}`;
}

/** "7 Dec" for chart axes. */
export function weekShortLabel(week: string): string {
  const a = parts(week);
  return `${a.d} ${MONTHS[a.m - 1].slice(0, 3)}`;
}

/** "December 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** "Dec 26" for chart axes. */
export function monthShortLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1].slice(0, 3)} ’${String(y).slice(2)}`;
}
