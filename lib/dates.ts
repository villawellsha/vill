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
