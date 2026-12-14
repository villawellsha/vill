// Money is whole pesos. Dates are stored in UTC and shown in Asia/Manila,
// which is UTC+8 all year (no daylight saving).

const pesoFormat = new Intl.NumberFormat("en-PH", { maximumFractionDigits: 0 });
export const peso = (amount: number) => `₱${pesoFormat.format(amount)}`;

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** "2026-12-14" for the Manila calendar day of a moment in time. */
export function manilaDay(at: Date | string): string {
  const date = typeof at === "string" ? new Date(at) : at;
  return new Date(date.getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/** The UTC instants where a Manila calendar day starts and ends. */
export function manilaDayRange(day: string): { start: string; end: string } {
  const start = new Date(`${day}T00:00:00.000Z`).getTime() - MANILA_OFFSET_MS;
  return { start: new Date(start).toISOString(), end: new Date(start + 24 * 60 * 60 * 1000).toISOString() };
}

const dateTime = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const dateOnly = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", day: "numeric", month: "short", year: "numeric" });

export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));
export const formatDate = (iso: string) => dateOnly.format(new Date(iso));
