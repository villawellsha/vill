import { RuleError, writeTx, type Db } from "./db-core";
import { parseEntry } from "./kpi/format";
import { activeMetrics, valueAt } from "./kpi/series";
import type { Dataset } from "./kpi/types";
import { addWeeks, isDate, isMonday, mondayOf } from "./kpi/weeks";

export const NOTE_MAX = 500;

/** Checks a week_start typed or sent by a form: a real Monday, not in the future. */
export function checkWeek(week: string, currentWeek: string): void {
  if (!isDate(week)) throw new RuleError("Choose a week.");
  if (!isMonday(week)) throw new RuleError(`${week} is not a Monday. That week starts on Monday ${mondayOf(week)}.`);
  if (week > currentWeek) throw new RuleError(`The week of ${week} is in the future. Future weeks cannot be entered.`);
}

export type WeekInput = {
  week: string;
  /** metric key -> what was typed. An empty string removes that entry. */
  values: Record<string, string>;
  note: string;
};

/**
 * Saves a whole week in one transaction: every typed value replaces what was
 * stored, an emptied field removes its entry (the week becomes missing for that
 * metric), and the note is saved or removed. Anything wrong anywhere on the
 * form saves nothing. Derived metrics are refused. Returns how many values
 * were written (new or changed) and how many were removed.
 */
export async function saveWeek(db: Db, input: WeekInput, currentWeek: string): Promise<{ saved: number; removed: number }> {
  checkWeek(input.week, currentWeek);
  const note = input.note.trim();
  if (note.length > NOTE_MAX) throw new RuleError(`The note is too long (limit ${NOTE_MAX} characters).`);

  return writeTx(db, async (t) => {
    const metrics = new Map((await t.all<{ id: number; key: string; name: string; kind: string; active: boolean }>("select id, key, name, kind, active from metrics")).map((m) => [m.key, m]));
    const writes: { id: number; value: number | null }[] = [];
    for (const [key, text] of Object.entries(input.values)) {
      const metric = metrics.get(key);
      if (!metric) throw new RuleError(`Unknown metric "${key}".`);
      if (metric.kind === "derived") throw new RuleError(`${metric.name} is calculated from other metrics and cannot be entered.`);
      if (!metric.active) throw new RuleError(`${metric.name} is archived. Make it active on the Metrics page before entering it.`);
      const value = parseEntry(text);
      if (value === "invalid") {
        throw new RuleError(
          /^\s*[₱]?\s*-/.test(text) ? `${metric.name}: values cannot be negative.` : `${metric.name}: "${text}" is not a number. Enter something like 64,300 or 92.5, or leave it empty.`,
        );
      }
      writes.push({ id: metric.id, value });
    }

    let saved = 0;
    let removed = 0;
    for (const w of writes) {
      if (w.value === null) {
        removed += (await t.run("delete from entries where metric_id = $1 and week_start = $2", [w.id, input.week])).rowCount;
      } else {
        // Replaces, never adds. An unchanged value keeps its source and timestamp.
        const result = await t.run(
          `insert into entries (metric_id, week_start, value, source) values ($1, $2, $3, 'manual')
           on conflict (metric_id, week_start) do update set value = excluded.value, source = 'manual', updated_at = now()
           where entries.value is distinct from excluded.value`,
          [w.id, input.week, w.value],
        );
        saved += result.rowCount;
      }
    }
    if (note === "") await t.run("delete from notes where week_start = $1", [input.week]);
    else {
      await t.run(
        `insert into notes (week_start, text) values ($1, $2)
         on conflict (week_start) do update set text = excluded.text, updated_at = now() where notes.text is distinct from excluded.text`,
        [input.week, note],
      );
    }
    return { saved, removed };
  });
}

/** Every active entered metric has a value that week. */
export function isFullyEntered(ds: Dataset, week: string): boolean {
  return activeMetrics(ds).filter((m) => m.kind === "entered").every((m) => valueAt(ds, m, week) !== null);
}

/**
 * The week the entry page opens on: the last completed week while it is not
 * fully entered (a week is entered after it ends), otherwise the week in progress.
 */
export function defaultEntryWeek(ds: Dataset, currentWeek: string): string {
  const last = addWeeks(currentWeek, -1);
  return isFullyEntered(ds, last) ? currentWeek : last;
}
