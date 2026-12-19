import type { KpiKey } from "./definitions";
import type { KpiRequest, KpiValue } from "./kpis";
import { previousPeriod, samePeriodLastYear, trendMonths, type Period } from "./periods";

/**
 * Rule 77: what a KPI page asks for. Each KPI for the chosen period, the
 * period before and the same period last year; and one KPI month by month
 * for the chart. All of it goes to the database in one list (lib/kpi/kpis.ts),
 * and is read back here in the same order. Pure, so it is tested without a
 * database.
 */
export type DashboardPlan = { keys: KpiKey[]; chartKey: KpiKey | null; period: Period; previous: Period; lastYear: Period; months: Period[]; requests: KpiRequest[] };
export type DashboardCard = { key: KpiKey; current: KpiValue; previous: KpiValue; lastYear: KpiValue };
export type ChartPoint = { month: Period; value: number | null; future: boolean };
export type Dashboard = { cards: DashboardCard[]; chart: ChartPoint[] };

export function planDashboard(keys: readonly KpiKey[], chartKey: KpiKey | null, period: Period): DashboardPlan {
  const previous = previousPeriod(period);
  const lastYear = samePeriodLastYear(period);
  const chart = chartKey && keys.includes(chartKey) ? chartKey : null;
  const months = chart ? trendMonths(period) : [];
  const requests: KpiRequest[] = [];
  for (const key of keys) {
    for (const span of [period, previous, lastYear]) requests.push({ key, from: span.from, to: span.to });
  }
  if (chart) for (const month of months) requests.push({ key: chart, from: month.from, to: month.to });
  return { keys: [...keys], chartKey: chart, period, previous, lastYear, months, requests };
}

export function readDashboard(plan: DashboardPlan, values: readonly KpiValue[], today: string): Dashboard | null {
  if (values.length !== plan.requests.length) return null;
  const cards = plan.keys.map((key, index) => ({ key, current: values[index * 3], previous: values[index * 3 + 1], lastYear: values[index * 3 + 2] }));
  const offset = plan.keys.length * 3;
  const chart = plan.months.map((month, index) => {
    const future = month.from > today;
    // A month that has not begun has no figure yet, whatever the function answers for it.
    return { month, value: future ? null : values[offset + index].value, future };
  });
  return { cards, chart };
}
