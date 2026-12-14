// Dates and "today" are Asia/Manila (UTC+8, no daylight saving).
const OFFSET_MS = 8 * 60 * 60 * 1000;
/** For SQL: date(created_at, '+8 hours') turns a UTC timestamp into a Manila date. */
export const SQL_MANILA = "'+8 hours'";

export function manilaDate(iso: string | Date): string {
  const time = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  return new Date(time + OFFSET_MS).toISOString().slice(0, 10);
}

export function manilaToday(now: Date = new Date()): string {
  return manilaDate(now);
}

export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** The UTC timestamp of a Manila wall-clock time on a Manila date. */
export function manilaToIso(date: string, time = "00:00:00"): string {
  return new Date(Date.parse(`${date}T${time}Z`) - OFFSET_MS).toISOString();
}

/** "2612" for December 2026 in Manila: the period in document numbers. */
export function manilaPeriod(iso: string): string {
  const d = manilaDate(iso);
  return d.slice(2, 4) + d.slice(5, 7);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "13 Dec 2026" */
export function formatDate(date: string): string {
  const [y, m, d] = date.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

/** "13 Dec 2026, 14:05" in Manila time. */
export function formatDateTime(iso: string): string {
  const shifted = new Date(Date.parse(iso) + OFFSET_MS).toISOString();
  return `${formatDate(shifted.slice(0, 10))}, ${shifted.slice(11, 16)}`;
}
