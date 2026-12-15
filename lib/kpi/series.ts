import type { Db } from "../db-core";
import { derive, DERIVED } from "./derived";
import { formatCompact, formatTarget, signed } from "./format";
import type { Dataset, Metric, Value } from "./types";
import { addWeeks, isMonday, weeksOfMonth } from "./weeks";

// Values, targets, week-on-week change, versus target and the monthly view.
// Everything except loadDataset is a pure function of a Dataset.

/** Reads everything the calculation layer needs in three queries. */
export async function loadDataset(db: Db): Promise<Dataset> {
  const [metrics, entries, overrides, notes, failures] = await Promise.all([
    db.all<Metric>(
      `select id, key, name, help, unit, direction, category, kind, aggregation, placement, target, alarm_weeks, sort, active, system, source_app
       from metrics order by sort, id`,
    ),
    db.all<{ key: string; week_start: string; value: number }>("select m.key, e.week_start, e.value from entries e join metrics m on m.id = e.metric_id"),
    db.all<{ key: string; week_start: string; target: number }>("select m.key, o.week_start, o.target from targets_override o join metrics m on m.id = o.metric_id"),
    db.all<{ week_start: string; text: string }>("select week_start, text from notes"),
    db.all<{ week: string; app: string; reason: string | null }>("select week, app, reason from suite_pulls where status = 'failed'"),
  ]);
  const pullFailures = new Map<string, Map<string, string>>();
  for (const f of failures) {
    let byApp = pullFailures.get(f.week);
    if (!byApp) pullFailures.set(f.week, (byApp = new Map()));
    byApp.set(f.app, f.reason ?? "it did not answer");
  }
  const nest = <T>(rows: T[], key: (r: T) => string, week: (r: T) => string, value: (r: T) => number) => {
    const out = new Map<string, Map<string, number>>();
    for (const r of rows) {
      let inner = out.get(key(r));
      if (!inner) out.set(key(r), (inner = new Map()));
      inner.set(week(r), Number(value(r)));
    }
    return out;
  };
  return {
    metrics: metrics.map((m) => ({ ...m, target: m.target === null ? null : Number(m.target), active: Boolean(m.active), system: Boolean(m.system) })),
    values: nest(entries, (r) => r.key, (r) => r.week_start, (r) => r.value),
    overrides: nest(overrides, (r) => r.key, (r) => r.week_start, (r) => r.target),
    notes: new Map(notes.map((n) => [n.week_start, n.text])),
    pullFailures,
  };
}

export function metricByKey(ds: Dataset, key: string): Metric {
  const metric = ds.metrics.find((m) => m.key === key);
  if (!metric) throw new Error(`Unknown metric "${key}".`);
  return metric;
}

export const activeMetrics = (ds: Dataset) => ds.metrics.filter((m) => m.active);

/** An entered value, or missing. */
export function enteredAt(ds: Dataset, key: string, week: string): Value {
  return ds.values.get(key)?.get(week) ?? null;
}

/** A metric's value for a week: entered, or calculated for a derived metric. Missing is null, never zero. */
export function valueAt(ds: Dataset, metric: Pick<Metric, "key" | "kind">, week: string): Value {
  if (metric.kind === "derived") return derive(metric.key, (key) => enteredAt(ds, key, week));
  return enteredAt(ds, metric.key, week);
}

/** The week's override if there is one, otherwise the metric's constant target, otherwise none. */
export function targetAt(ds: Dataset, metric: Pick<Metric, "key" | "target">, week: string): Value {
  return ds.overrides.get(metric.key)?.get(week) ?? metric.target ?? null;
}

/** Every week that has at least one entry, oldest first. */
export function weeksWithEntries(ds: Dataset): string[] {
  const weeks = new Set<string>();
  for (const byWeek of ds.values.values()) for (const week of byWeek.keys()) weeks.add(week);
  return [...weeks].sort();
}

/**
 * The week the dashboard is "as of": the picked week when it is a Monday that
 * is not in the future, otherwise the latest week with at least one entry, no
 * later than the current calendar week. Null when there is nothing to show.
 */
export function referenceWeek(ds: Dataset, currentWeek: string, picked?: string | null): string | null {
  if (picked && isMonday(picked) && picked <= currentWeek) return picked;
  const weeks = weeksWithEntries(ds).filter((w) => w <= currentWeek);
  return weeks.length > 0 ? weeks[weeks.length - 1] : null;
}

// ── Week-on-week change ─────────────────────────────────────────────────────

export type Change = {
  /** pct = percent change, pts = percentage points, abs = plain difference (the week before was zero) */
  kind: "pct" | "pts" | "abs";
  /** In the units of `kind`. */
  delta: number;
  /** Which way the number moved. */
  arrow: "up" | "down" | "flat";
  /** Whether that is good. Neutral for a change too small to matter. */
  tone: "good" | "bad" | "neutral";
  /** "+8.2%", "−2.1 pts", "+2" */
  label: string;
  /** Relative size of the move in percent, for ranking. */
  size: number;
  previous: number;
};

const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Compares a value with the one before it. The arrow shows which way the
 * number moved; the tone shows whether that is good for this metric.
 */
export function compare(metric: Pick<Metric, "unit" | "direction">, current: Value, previous: Value): Change | null {
  if (current === null || previous === null) return null;
  const diff = tidy(current - previous);
  const arrow = diff > 0 ? "up" : diff < 0 ? "down" : "flat";
  const relative = previous !== 0 ? tidy((diff / Math.abs(previous)) * 100) : null;

  let kind: Change["kind"];
  let delta: number;
  let label: string;
  let small: boolean;
  if (metric.unit === "percent") {
    kind = "pts";
    delta = diff;
    label = `${signed(diff)} pts`;
    small = Math.abs(diff) < 0.1;
  } else if (relative !== null) {
    kind = "pct";
    delta = relative;
    label = `${signed(relative)}%`;
    small = Math.abs(relative) < 0.5;
  } else if (diff === 0) {
    kind = "pct";
    delta = 0;
    label = "0.0%";
    small = true;
  } else {
    // From zero there is no percentage to speak of.
    kind = "abs";
    delta = diff;
    label = signed(diff, Number.isInteger(diff) ? 0 : 1);
    small = false;
  }
  const better = metric.direction === "up" ? diff > 0 : diff < 0;
  return {
    kind,
    delta,
    arrow,
    tone: small || arrow === "flat" ? "neutral" : better ? "good" : "bad",
    label,
    size: relative !== null ? Math.abs(relative) : diff === 0 ? 0 : 100,
    previous,
  };
}

/** The reference week against the calendar week immediately before it. */
export function changeAt(ds: Dataset, metric: Metric, week: string): Change | null {
  return compare(metric, valueAt(ds, metric, week), valueAt(ds, metric, addWeeks(week, -1)));
}

// ── Versus target ───────────────────────────────────────────────────────────

/** Up-is-better: on target when value ≥ target. Down-is-better: when value ≤ target. Exactly on target is on target. */
export function onTarget(metric: Pick<Metric, "direction">, value: Value, target: Value): boolean | null {
  if (value === null || target === null) return null;
  return metric.direction === "up" ? value >= target : value <= target;
}

export type TargetBar = {
  onTarget: boolean;
  /** How far along the bar the value reaches, 0 to 1. */
  fill: number;
  /** Where the target tick sits, 0 to 1. */
  mark: number;
  /** "₱68.4k of ₱60k", "3 of max 1" */
  label: string;
};

export function versusTarget(metric: Pick<Metric, "unit" | "direction">, value: Value, target: Value): TargetBar | null {
  if (value === null || target === null) return null;
  const scale = Math.max(value, target);
  return {
    onTarget: onTarget(metric, value, target)!,
    fill: scale > 0 ? value / scale : 0,
    mark: scale > 0 ? target / scale : 0,
    label: `${formatCompact(metric.unit, value)} of ${metric.direction === "down" ? "max " : ""}${formatTarget(metric.unit, target, true)}`,
  };
}

// ── Monthly view ────────────────────────────────────────────────────────────

export type Monthly = {
  month: string;
  value: Value;
  target: Value;
  onTarget: boolean | null;
  weeksWithData: number;
  weeksInMonth: number;
  /** Some weeks are missing, or the month is still in progress. */
  partial: boolean;
  /** "3 of 4 weeks" */
  coverage: string;
};

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => (xs.length > 0 ? sum(xs) / xs.length : null);

/**
 * A metric's figure for a month (weeks grouped by the month of their Monday),
 * counting only weeks up to `asOf`.
 *  - sum metrics: the sum of the weeks that have values; target = the sum of those weeks' targets
 *  - average metrics: the mean of the weeks that have values
 *  - derived metrics: the formula applied to the monthly sums of its inputs
 * A month with no values is missing.
 */
export function monthly(ds: Dataset, metric: Metric, month: string, asOf: string): Monthly {
  const all = weeksOfMonth(month);
  const weeks = all.filter((w) => w <= asOf);
  const present = weeks.filter((w) => valueAt(ds, metric, w) !== null);
  const targets = present.map((w) => targetAt(ds, metric, w));
  const everyTarget = targets.length > 0 && targets.every((t) => t !== null);

  let value: Value;
  let target: Value;
  if (metric.kind === "derived") {
    const monthSum = (key: string): Value => {
      const values = weeks.map((w) => enteredAt(ds, key, w)).filter((v): v is number => v !== null);
      return values.length > 0 ? sum(values) : null;
    };
    value = DERIVED[metric.key] ? derive(metric.key, monthSum) : null;
    target = everyTarget ? mean(targets as number[]) : null;
  } else {
    const values = present.map((w) => valueAt(ds, metric, w) as number);
    if (metric.aggregation === "sum") {
      value = values.length > 0 ? sum(values) : null;
      target = everyTarget ? sum(targets as number[]) : null;
    } else {
      value = mean(values);
      target = everyTarget ? mean(targets as number[]) : null;
    }
  }
  if (value === null) target = present.length > 0 ? target : null;

  return {
    month,
    value,
    target,
    onTarget: onTarget(metric, value, target),
    weeksWithData: present.length,
    weeksInMonth: all.length,
    partial: value !== null && present.length < all.length,
    coverage: `${present.length} of ${all.length} weeks`,
  };
}
