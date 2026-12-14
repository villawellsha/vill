import { activeAlarms, clearedAlarms, missingNotices, type Alarm, type Cleared, type Notice } from "./alarms";
import { scorecard, type Tile } from "./charts";
import { formatTarget, formatValue } from "./format";
import { activeMetrics, changeAt, targetAt, valueAt, type Change } from "./series";
import type { Dataset, Metric } from "./types";
import { weekRangeLabel } from "./weeks";

// The Monday review: written by rules, not by AI.

export const REVIEW_LIST_LIMIT = 5;

/** "Booking revenue rose 8.2% to ₱68,400, above the ₱60,000 target" */
export function changeSentence(metric: Pick<Metric, "name" | "unit" | "direction">, value: number, change: Change, target: number | null): string {
  const verb = change.arrow === "down" ? "fell" : "rose";
  const amount = Math.abs(change.delta);
  const by = change.kind === "pct" ? `${amount.toFixed(1)}%` : change.kind === "pts" ? `${amount.toFixed(1)} pts` : `by ${formatValue(metric.unit === "percent" ? "count" : metric.unit, amount)}`;
  let clause = "";
  if (target !== null) {
    const shown = formatTarget(metric.unit, target);
    if (metric.direction === "up") clause = `, ${value > target ? "above" : value < target ? "below" : "on"} the ${shown} target`;
    else clause = `, ${value <= target ? "within" : "over"} the limit of ${shown}`;
  }
  return `${metric.name} ${verb} ${by} to ${formatValue(metric.unit, value)}${clause}`;
}

export type ReviewLine = { key: string; text: string; /** Relative size of the change, percent. */ size: number };

export type Review = {
  week: string;
  weekLabel: string;
  headline: string;
  scorecard: Tile[];
  improved: ReviewLine[];
  worse: ReviewLine[];
  /** How many more changed than are listed. */
  improvedMore: number;
  worseMore: number;
  alarms: Alarm[];
  cleared: Cleared[];
  missing: Notice[];
  note: string | null;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export type Verdict = {
  /** Scorecard metrics on target. */
  on: number;
  total: number;
  noData: number;
  alarms: number;
  /** good = everything on target and no alarms; bad = an alarm is active; warn = anything in between. */
  tone: "good" | "bad" | "warn";
  /** "Good week", "Needs attention", "Mixed week" */
  word: string;
};

/** The five-second answer: was the week good? */
export function verdict(tiles: Tile[], alarmCount: number): Verdict {
  const on = tiles.filter((t) => t.bar?.onTarget).length;
  const noData = tiles.filter((t) => t.missing).length;
  const tone = alarmCount > 0 ? "bad" : on === tiles.length ? "good" : "warn";
  return { on, total: tiles.length, noData, alarms: alarmCount, tone, word: tone === "good" ? "Good week" : tone === "bad" ? "Needs attention" : noData === tiles.length ? "No data yet" : "Mixed week" };
}

export function headline(tiles: Tile[], alarmCount: number): string {
  const { on, noData } = verdict(tiles, alarmCount);
  const missing = noData > 0 ? ` (${noData} ${plural(noData, "has", "have")} no data)` : "";
  const alarms = alarmCount === 0 ? "no alarms are active" : `${alarmCount} ${plural(alarmCount, "alarm is", "alarms are")} active`;
  return `${on} of ${tiles.length} scorecard ${plural(tiles.length, "metric", "metrics")} ${plural(on, "is", "are")} on target${missing} and ${alarms}.`;
}

export function buildReview(ds: Dataset, week: string): Review {
  const tiles = scorecard(ds, week);
  const alarms = activeAlarms(ds, week);

  const improved: ReviewLine[] = [];
  const worse: ReviewLine[] = [];
  for (const metric of activeMetrics(ds)) {
    const change = changeAt(ds, metric, week);
    if (!change || change.tone === "neutral") continue;
    const line = { key: metric.key, text: changeSentence(metric, valueAt(ds, metric, week)!, change, targetAt(ds, metric, week)), size: change.size };
    (change.tone === "good" ? improved : worse).push(line);
  }
  // Biggest move first.
  improved.sort((a, b) => b.size - a.size);
  worse.sort((a, b) => b.size - a.size);

  return {
    week,
    weekLabel: weekRangeLabel(week),
    headline: headline(tiles, alarms.length),
    scorecard: tiles,
    improved: improved.slice(0, REVIEW_LIST_LIMIT),
    worse: worse.slice(0, REVIEW_LIST_LIMIT),
    improvedMore: Math.max(0, improved.length - REVIEW_LIST_LIMIT),
    worseMore: Math.max(0, worse.length - REVIEW_LIST_LIMIT),
    alarms,
    cleared: clearedAlarms(ds, week),
    missing: missingNotices(ds, week),
    note: ds.notes.get(week) ?? null,
  };
}
