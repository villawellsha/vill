// Small date helpers shared by the browser form and the server. Dates are
// plain "YYYY-MM-DD" text; the business runs on Manila time.

/** True for a real calendar date written as YYYY-MM-DD. */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Today's date in Manila, as YYYY-MM-DD. */
export function manilaToday(): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila", dateStyle: "short" }).format(new Date());
}

/** "2027-01-09" -> "Saturday, January 9, 2027". */
export function longDate(value: string): string {
  if (!isRealDate(value)) return value;
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "full" }).format(new Date(Date.UTC(year, month - 1, day)));
}

/** "08:00" -> "8:00 AM", "16:30" -> "4:30 PM". Anything else comes back unchanged. */
export function clockTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  if (hour > 24) return value;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${match[2]} ${hour % 24 < 12 ? "AM" : "PM"}`;
}
