import { DERIVED } from "./derived";
import { formatTarget, formatValue } from "./format";
import { activeMetrics, enteredAt, onTarget, targetAt, valueAt } from "./series";
import type { Dataset, Metric } from "./types";
import { addWeeks } from "./weeks";

// Alarms: N consecutive breach weeks ending at the reference week.

/** True = breach (has a value and a target, and is off target). Null = no value or no target: neither a breach nor a pass. */
export function breachAt(ds: Dataset, metric: Metric, week: string): boolean | null {
  const ok = onTarget(metric, valueAt(ds, metric, week), targetAt(ds, metric, week));
  return ok === null ? null : !ok;
}

/** Consecutive breach weeks counting back from `week`. A missing week ends the count. */
export function streakAt(ds: Dataset, metric: Metric, week: string): number {
  let n = 0;
  for (let w = week; breachAt(ds, metric, w) === true; w = addWeeks(w, -1)) n++;
  return n;
}

/** In alarm when alarm_weeks is set and the last alarm_weeks calendar weeks ending at `week` are all breaches. */
export function alarmAt(ds: Dataset, metric: Metric, week: string): { inAlarm: boolean; streak: number } {
  const streak = streakAt(ds, metric, week);
  return { inAlarm: metric.alarm_weeks !== null && streak >= metric.alarm_weeks, streak };
}

/** "Gross margin 3 weeks below 65%", "Cancellations 4 weeks above 1" */
export function alarmText(metric: Pick<Metric, "name" | "unit" | "direction">, streak: number, target: number): string {
  return `${metric.name} ${streak} ${streak === 1 ? "week" : "weeks"} ${metric.direction === "up" ? "below" : "above"} ${formatTarget(metric.unit, target)}`;
}

export type Alarm = {
  metric: Metric;
  streak: number;
  /** The target at the reference week. */
  target: number;
  text: string;
  /** First fired this week. */
  isNew: boolean;
};

/** Every active metric in alarm at `week`, in display order. */
export function activeAlarms(ds: Dataset, week: string): Alarm[] {
  const out: Alarm[] = [];
  for (const metric of activeMetrics(ds)) {
    const { inAlarm, streak } = alarmAt(ds, metric, week);
    if (!inAlarm) continue;
    const target = targetAt(ds, metric, week)!;
    out.push({ metric, streak, target, text: alarmText(metric, streak, target), isNew: !alarmAt(ds, metric, addWeeks(week, -1)).inAlarm });
  }
  return out;
}

export type Cleared = { metric: Metric; text: string };

/** Metrics that were in alarm the week before and are back on target at `week`. Missing data clears nothing. */
export function clearedAlarms(ds: Dataset, week: string): Cleared[] {
  const out: Cleared[] = [];
  for (const metric of activeMetrics(ds)) {
    if (breachAt(ds, metric, week) !== false) continue;
    if (!alarmAt(ds, metric, addWeeks(week, -1)).inAlarm) continue;
    const word = metric.direction === "up" ? "target" : "limit";
    out.push({
      metric,
      text: `${metric.name} is back on target at ${formatValue(metric.unit, valueAt(ds, metric, week))} (${word} ${formatTarget(metric.unit, targetAt(ds, metric, week))})`,
    });
  }
  return out;
}

export type Notice = { metric: Metric; text: string };

/**
 * The amber "no data" notices: every active entered metric with no value at
 * `week`. A derived metric gets its own notice only when its inputs were all
 * entered and it still cannot be calculated (its divisor is zero); otherwise
 * the missing input's notice already explains it. These are not alarms.
 */
export function missingNotices(ds: Dataset, week: string): Notice[] {
  const out: Notice[] = [];
  for (const metric of activeMetrics(ds)) {
    if (valueAt(ds, metric, week) !== null) continue;
    if (metric.kind === "entered") {
      // SPEC-07: when the automatic pull for this metric failed, say why.
      const reason = metric.source_app ? ds.pullFailures?.get(week)?.get(metric.source_app) : undefined;
      out.push({ metric, text: `No data for ${metric.name} this week${reason ? `: ${reason}` : ""}` });
      continue;
    }
    const def = DERIVED[metric.key];
    if (!def || def.inputs.some((key) => enteredAt(ds, key, week) === null)) continue;
    const divisor = ds.metrics.find((m) => m.key === def.divisor);
    out.push({ metric, text: `${metric.name} cannot be calculated this week (${divisor?.name ?? def.divisor} is zero)` });
  }
  return out;
}
