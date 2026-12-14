import "server-only";
import { getDb } from "./db";
import { loadDataset, weeksWithEntries } from "./kpi/series";
import type { Dataset } from "./kpi/types";
import { addWeeks, weekOfInstant, weekRangeLabel } from "./kpi/weeks";
import type { WeekOption } from "@/components/week-select";

/** What every page starts from: the data and the calendar week in progress in Manila. */
export async function pageData(): Promise<{ ds: Dataset; currentWeek: string }> {
  return { ds: await loadDataset(await getDb()), currentWeek: weekOfInstant() };
}

export const firstParam = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

/** Options for the week picker: newest first. `mark` adds a suffix to a week's label. */
export function weekOptions(weeks: string[], mark: (week: string) => string = () => ""): WeekOption[] {
  return [...weeks].sort().reverse().map((w) => ({ value: w, label: `${weekRangeLabel(w)}${mark(w)}` }));
}

/** Weeks the dashboard can show: every week with data up to now, plus the picked one. */
export function dashboardWeeks(ds: Dataset, currentWeek: string, week: string): { options: WeekOption[]; previous: string | null; next: string | null } {
  const withData = weeksWithEntries(ds).filter((w) => w <= currentWeek);
  const all = [...new Set([...withData, week])].sort();
  const latest = withData[withData.length - 1] ?? week;
  return {
    options: weekOptions(all, (w) => (w === latest ? " · latest" : "")),
    previous: all.some((w) => w < week) ? addWeeks(week, -1) : null,
    next: week < latest ? addWeeks(week, 1) : null,
  };
}
