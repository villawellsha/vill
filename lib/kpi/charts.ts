import { alarmAt, alarmText, breachAt } from "./alarms";
import { formatCompact, formatTarget, formatValue } from "./format";
import { activeMetrics, changeAt, metricByKey, monthly, onTarget, targetAt, valueAt, versusTarget, type Change, type TargetBar } from "./series";
import type { Dataset, Direction, Metric, Unit, Value } from "./types";
import { monthLabel, monthOfWeek, monthShortLabel, weekRangeLabel, weekShortLabel, weeksEndingAt } from "./weeks";

// Ready-to-draw props for the dashboard. The chart components do no maths:
// everything they show is worked out here, and a week with no value is null
// in every series (never zero), so it is drawn as a gap.

export const CHART_WEEKS = 26;
export const SPARK_WEEKS = 12;

export type SparkPoint = { week: string; value: Value };

export function sparkline(ds: Dataset, metric: Metric, week: string, count = SPARK_WEEKS): SparkPoint[] {
  return weeksEndingAt(week, count).map((w) => ({ week: w, value: valueAt(ds, metric, w) }));
}

export type Tile = {
  key: string;
  name: string;
  help: string | null;
  unit: Unit;
  direction: Direction;
  value: Value;
  /** Compact, for the tile: ₱64.3k */
  valueText: string;
  /** Full, for hover: ₱64,300 */
  valueFull: string;
  target: Value;
  targetText: string;
  bar: TargetBar | null;
  change: Change | null;
  spark: SparkPoint[];
  inAlarm: boolean;
  streak: number;
  alarmText: string | null;
  /** No value this week. */
  missing: boolean;
};

export function tile(ds: Dataset, metric: Metric, week: string): Tile {
  const value = valueAt(ds, metric, week);
  const target = targetAt(ds, metric, week);
  const { inAlarm, streak } = alarmAt(ds, metric, week);
  return {
    key: metric.key,
    name: metric.name,
    help: metric.help,
    unit: metric.unit,
    direction: metric.direction,
    value,
    valueText: formatCompact(metric.unit, value),
    valueFull: formatValue(metric.unit, value),
    target,
    targetText: formatTarget(metric.unit, target),
    bar: versusTarget(metric, value, target),
    change: changeAt(ds, metric, week),
    spark: sparkline(ds, metric, week),
    inAlarm,
    streak,
    alarmText: inAlarm && target !== null ? alarmText(metric, streak, target) : null,
    missing: value === null,
  };
}

const placed = (ds: Dataset, placement: Metric["placement"]) => activeMetrics(ds).filter((m) => m.placement === placement);

export const scorecard = (ds: Dataset, week: string): Tile[] => placed(ds, "scorecard").map((m) => tile(ds, m, week));
export const opsStrip = (ds: Dataset, week: string): Tile[] => placed(ds, "ops").map((m) => tile(ds, m, week));

// ── Revenue chart ───────────────────────────────────────────────────────────

export type RevenuePoint = {
  /** The week's Monday, or the month. */
  key: string;
  /** Axis label. */
  label: string;
  /** Tooltip title. */
  title: string;
  value: Value;
  target: Value;
  onTarget: boolean | null;
  valueText: string;
  targetText: string;
  /** Change against the week or month before, e.g. "+8.2%". */
  changeText: string | null;
  changeTone: Change["tone"] | null;
  note: string | null;
  /** Monthly only: some weeks missing or month in progress. */
  partial: boolean;
  coverage: string | null;
  isRef: boolean;
};

const revenueMetric = (ds: Dataset) => metricByKey(ds, "revenue");

export function revenueWeekly(ds: Dataset, week: string, count = CHART_WEEKS): RevenuePoint[] {
  const metric = revenueMetric(ds);
  return weeksEndingAt(week, count).map((w) => {
    const value = valueAt(ds, metric, w);
    const target = targetAt(ds, metric, w);
    const change = changeAt(ds, metric, w);
    return {
      key: w,
      label: weekShortLabel(w),
      title: `Week of ${weekRangeLabel(w)}`,
      value,
      target,
      onTarget: onTarget(metric, value, target),
      valueText: formatValue(metric.unit, value),
      targetText: formatTarget(metric.unit, target),
      changeText: change?.label ?? null,
      changeTone: change?.tone ?? null,
      note: ds.notes.get(w) ?? null,
      partial: false,
      coverage: null,
      isRef: w === week,
    };
  });
}

/** The months touched by the same 26 weeks, each summed as of the reference week. */
export function revenueMonthly(ds: Dataset, week: string, count = CHART_WEEKS): RevenuePoint[] {
  const metric = revenueMetric(ds);
  const months = [...new Set(weeksEndingAt(week, count).map(monthOfWeek))];
  return months.map((month) => {
    const m = monthly(ds, metric, month, week);
    return {
      key: month,
      label: monthShortLabel(month),
      title: monthLabel(month),
      value: m.value,
      target: m.target,
      onTarget: m.onTarget,
      valueText: formatValue(metric.unit, m.value),
      targetText: formatTarget(metric.unit, m.target),
      changeText: null,
      changeTone: null,
      note: null,
      partial: m.partial,
      coverage: m.coverage,
      isRef: month === monthOfWeek(week),
    };
  });
}

// ── Cost stack ──────────────────────────────────────────────────────────────

export type CostPoint = {
  week: string;
  label: string;
  title: string;
  revenue: Value;
  /** One entry per cost metric; null where that cost was not entered. */
  costs: Record<string, Value>;
  /** Null unless every cost was entered. */
  total: Value;
  /** Revenue minus all costs. Null unless everything was entered. */
  surplus: Value;
  revenueText: string;
  totalText: string;
  surplusText: string;
  costTexts: Record<string, string>;
};

export type CostStack = { series: { key: string; name: string }[]; points: CostPoint[] };

export function costStack(ds: Dataset, week: string, count = CHART_WEEKS): CostStack {
  const revenue = revenueMetric(ds);
  const costMetrics = activeMetrics(ds).filter((m) => m.category === "cost" && m.kind === "entered");
  const points = weeksEndingAt(week, count).map((w) => {
    const rev = valueAt(ds, revenue, w);
    const costs: Record<string, Value> = {};
    const costTexts: Record<string, string> = {};
    for (const m of costMetrics) {
      costs[m.key] = valueAt(ds, m, w);
      costTexts[m.key] = formatValue("peso", costs[m.key]);
    }
    const values = Object.values(costs);
    const total = values.length > 0 && values.every((v) => v !== null) ? (values as number[]).reduce((a, b) => a + b, 0) : null;
    const surplus = rev !== null && total !== null ? rev - total : null;
    return {
      week: w,
      label: weekShortLabel(w),
      title: `Week of ${weekRangeLabel(w)}`,
      revenue: rev,
      costs,
      total,
      surplus,
      revenueText: formatValue("peso", rev),
      totalText: formatValue("peso", total),
      surplusText: surplus === null ? formatValue("peso", null) : surplus < 0 ? `−${formatValue("peso", -surplus)}` : formatValue("peso", surplus),
      costTexts,
    };
  });
  return { series: costMetrics.map((m) => ({ key: m.key, name: m.name })), points };
}

// ── Funnel ──────────────────────────────────────────────────────────────────

export type Funnel = {
  month: string;
  monthLabel: string;
  coverage: string;
  partial: boolean;
  stages: { key: string; name: string; value: Value; valueText: string; /** Width against the first stage, 0 to 1. */ share: number | null }[];
  /** Conversion between each stage and the next. */
  steps: { label: string; pct: Value; pctText: string }[];
  overall: Value;
  overallText: string;
};

const FUNNEL_KEYS = ["enquiries", "reservations", "confirmed"] as const;
const pct = (top: Value, bottom: Value): Value => (top === null || bottom === null || bottom === 0 ? null : (top / bottom) * 100);

/** Enquiries → reservations → confirmed for the month of `week`, from the monthly sums. */
export function funnel(ds: Dataset, week: string): Funnel {
  const month = monthOfWeek(week);
  const months = FUNNEL_KEYS.map((key) => ({ metric: metricByKey(ds, key), m: monthly(ds, metricByKey(ds, key), month, week) }));
  const first = months[0].m.value;
  const stages = months.map(({ metric, m }) => ({
    key: metric.key,
    name: metric.name,
    value: m.value,
    valueText: formatValue("count", m.value),
    share: m.value !== null && first !== null && first > 0 ? Math.min(1, m.value / first) : null,
  }));
  const steps = [0, 1].map((i) => {
    const value = pct(stages[i + 1].value, stages[i].value);
    return { label: `${stages[i].name} → ${stages[i + 1].name}`, pct: value, pctText: formatValue("percent", value) };
  });
  const overall = pct(stages[2].value, stages[0].value);
  return {
    month,
    monthLabel: monthLabel(month),
    coverage: months[0].m.coverage,
    partial: months[0].m.partial,
    stages,
    steps,
    overall,
    overallText: formatValue("percent", overall),
  };
}

// ── Alarm chart ─────────────────────────────────────────────────────────────

export type AlarmPoint = { week: string; label: string; value: Value; target: Value; breach: boolean | null; valueText: string; targetText: string };

/** The breaching weeks against target, with a little context before them. */
export function alarmChart(ds: Dataset, metric: Metric, week: string): AlarmPoint[] {
  const count = Math.min(12, Math.max(6, alarmAt(ds, metric, week).streak + 2));
  return weeksEndingAt(week, count).map((w) => ({
    week: w,
    label: weekShortLabel(w),
    value: valueAt(ds, metric, w),
    target: targetAt(ds, metric, w),
    breach: breachAt(ds, metric, w),
    valueText: formatCompact(metric.unit, valueAt(ds, metric, w)),
    targetText: formatTarget(metric.unit, targetAt(ds, metric, w)),
  }));
}
