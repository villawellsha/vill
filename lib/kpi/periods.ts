import { addDays, isIsoDate } from "@/lib/dates";

/**
 * Rule 77: a KPI page is shown by month, quarter or year, with the previous
 * period and the same period last year beside it. Pure calendar arithmetic on
 * Manila dates (YYYY-MM-DD), so it is tested without a clock.
 */
export const PERIOD_KINDS = ["month", "quarter", "year"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];
export type Period = { kind: PeriodKind; from: string; to: string; label: string };

const pad = (value: number) => String(value).padStart(2, "0");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const lastDayOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function isPeriodKind(value: unknown): value is PeriodKind {
  return typeof value === "string" && (PERIOD_KINDS as readonly string[]).includes(value);
}

function build(kind: PeriodKind, year: number, firstMonth: number): Period {
  // Months outside 1..12 roll into the neighbouring year.
  const start = new Date(Date.UTC(year, firstMonth - 1, 1));
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth() + 1;
  const length = kind === "month" ? 1 : kind === "quarter" ? 3 : 12;
  const endMonth = m + length - 1;
  const label = kind === "month" ? `${MONTHS[m - 1]} ${y}` : kind === "quarter" ? `Q${(m - 1) / 3 + 1} ${y}` : String(y);
  return { kind, from: `${y}-${pad(m)}-01`, to: `${y}-${pad(endMonth)}-${pad(lastDayOf(y, endMonth))}`, label };
}

/** The month, quarter or year that holds `day`. */
export function periodOf(kind: PeriodKind, day: string): Period {
  const [year, month] = day.split("-").map(Number);
  if (kind === "month") return build(kind, year, month);
  if (kind === "quarter") return build(kind, year, month - ((month - 1) % 3));
  return build(kind, year, 1);
}

const step = (kind: PeriodKind) => (kind === "month" ? 1 : kind === "quarter" ? 3 : 12);
const parts = (period: Period) => period.from.split("-").map(Number) as [number, number, number];

/** The period `count` steps away: -1 is the one before, 1 the one after. */
export function shiftPeriod(period: Period, count: number): Period {
  const [year, month] = parts(period);
  return build(period.kind, year, month + count * step(period.kind));
}

export const previousPeriod = (period: Period) => shiftPeriod(period, -1);

export function samePeriodLastYear(period: Period): Period {
  const [year, month] = parts(period);
  return build(period.kind, year - 1, month);
}

/** The months of a period, oldest first: one for a month, three for a quarter, twelve for a year. */
export function monthsOf(period: Period): Period[] {
  const [year, month] = parts(period);
  return Array.from({ length: step(period.kind) }, (_, index) => build("month", year, month + index));
}

/**
 * What a trend chart covers: the months of a quarter or a year, or for a
 * single month the six months that end with it.
 */
export function trendMonths(period: Period): Period[] {
  if (period.kind !== "month") return monthsOf(period);
  return Array.from({ length: 6 }, (_, index) => shiftPeriod(period, index - 5));
}

type Query = Record<string, string | string[] | undefined>;
const single = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

/** The period asked for in the address (`?period=month&at=2027-01`). Anything else: this month. */
export function readPeriod(query: Query, today: string): Period {
  const kind = isPeriodKind(single(query.period)) ? (single(query.period) as PeriodKind) : "month";
  const at = single(query.at);
  const day = /^\d{4}-\d{2}$/.test(at) && isIsoDate(`${at}-01`) && at >= "2000-01" && at <= "2100-12" ? `${at}-01` : today;
  return periodOf(kind, day);
}

/** The `at` value of a period, for links. */
export const periodAt = (period: Period) => period.from.slice(0, 7);

/** True when the period has not ended yet on `today`. */
export const isOpenPeriod = (period: Period, today: string) => period.to >= today;

/** Monday to Sunday of the week before the one that holds `today`. */
export function lastWeek(today: string): { from: string; to: string } {
  const [year, month, date] = today.split("-").map(Number);
  const weekday = (new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7; // Monday is 0
  const monday = addDays(today, -weekday - 7);
  return { from: monday, to: addDays(monday, 6) };
}
