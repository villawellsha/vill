import { z } from "zod";
import { RuleError, writeTx, type Db } from "./db-core";
import { parseEntry } from "./kpi/format";
import { AGGREGATIONS, CATEGORIES, DIRECTIONS, PLACEMENTS, UNITS } from "./kpi/types";
import { isDate, isMonday, mondayOf } from "./kpi/weeks";

// Creating, editing, archiving and deleting metrics, and per-week target overrides.

const optionalNumber = (label: string) =>
  z.union([z.number(), z.string(), z.null()]).transform((v, ctx) => {
    if (v === null) return null;
    const parsed = typeof v === "number" ? v : parseEntry(v);
    if (parsed === "invalid" || (typeof parsed === "number" && (!Number.isFinite(parsed) || parsed < 0))) {
      ctx.addIssue({ code: "custom", message: `${label}: enter a number that is not negative, or leave it empty.` });
      return z.NEVER;
    }
    return parsed;
  });

const fieldsSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(60, "Name is too long."),
  help: z
    .union([z.string(), z.null()])
    .transform((v) => (v ?? "").trim())
    .pipe(z.string().max(160, "Help text is too long."))
    .transform((v) => (v === "" ? null : v)),
  unit: z.enum(UNITS as [string, ...string[]], "Choose a unit."),
  direction: z.enum(DIRECTIONS as [string, ...string[]], "Choose which direction is better."),
  category: z.enum(CATEGORIES as [string, ...string[]], "Choose a category."),
  aggregation: z.enum(AGGREGATIONS as [string, ...string[]], "Choose how months are added up."),
  placement: z.enum(PLACEMENTS as [string, ...string[]], "Choose a placement."),
  target: optionalNumber("Target"),
  alarm_weeks: optionalNumber("Alarm after").refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 52), "Alarm after: enter a whole number of weeks from 1 to 52, or leave it empty."),
  sort: z.coerce.number("Sort order must be a whole number.").int("Sort order must be a whole number.").min(0).max(100000),
  active: z.boolean(),
});

const derivedSchema = fieldsSchema.pick({ name: true, target: true, alarm_weeks: true, placement: true });

const keySchema = z.string().regex(/^[a-z0-9_]{1,40}$/, "Key: use lowercase letters, digits and underscores only (up to 40).");

export type MetricInput = {
  name: string;
  help: string | null;
  unit: string;
  direction: string;
  category: string;
  aggregation: string;
  placement: string;
  target: number | string | null;
  alarm_weeks: number | string | null;
  sort: number | string;
  active: boolean;
};

type Stored = { id: number; key: string; name: string; kind: string; system: boolean };

async function find(db: Db, id: number): Promise<Stored> {
  const metric = await db.get<Stored>("select id, key, name, kind, system from metrics where id = $1", [id]);
  if (!metric) throw new RuleError("Metric not found. It may have been deleted.");
  return metric;
}

/** New metrics are always entered by hand; the derived ones are a fixed list in code. */
export async function createMetric(db: Db, input: MetricInput & { key: string }): Promise<{ id: number }> {
  const key = keySchema.parse(input.key);
  const m = fieldsSchema.parse(input);
  return writeTx(db, async (t) => {
    if (await t.get("select 1 from metrics where key = $1", [key])) throw new RuleError(`The key "${key}" is already used by another metric.`);
    const row = await t.get<{ id: number }>(
      `insert into metrics (key, name, help, unit, direction, category, kind, aggregation, placement, target, alarm_weeks, sort, active, system)
       values ($1, $2, $3, $4, $5, $6, 'entered', $7, $8, $9, $10, $11, $12, false) returning id`,
      [key, m.name, m.help, m.unit, m.direction, m.category, m.aggregation, m.placement, m.target, m.alarm_weeks, m.sort, m.active],
    );
    return { id: row!.id };
  });
}

/**
 * Edits a metric. The key never changes. Derived metrics take a new name,
 * target, alarm and placement only. Metrics that feed a derived one cannot be archived.
 */
export async function updateMetric(db: Db, id: number, input: MetricInput): Promise<void> {
  await writeTx(db, async (t) => {
    const metric = await find(t, id);
    if (metric.kind === "derived") {
      // The form does not send the locked fields, so only these four are read.
      const m = derivedSchema.parse(input);
      await t.run("update metrics set name = $2, target = $3, alarm_weeks = $4, placement = $5 where id = $1", [id, m.name, m.target, m.alarm_weeks, m.placement]);
      return;
    }
    const m = fieldsSchema.parse(input);
    if (metric.system && !m.active) throw new RuleError(`${metric.name} feeds a calculated metric, so it cannot be archived.`);
    await t.run(
      `update metrics set name = $2, help = $3, unit = $4, direction = $5, category = $6, aggregation = $7, placement = $8,
         target = $9, alarm_weeks = $10, sort = $11, active = $12 where id = $1`,
      [id, m.name, m.help, m.unit, m.direction, m.category, m.aggregation, m.placement, m.target, m.alarm_weeks, m.sort, m.active],
    );
  });
}

/** Only a metric with no data can be deleted; one with data is archived instead. */
export async function deleteMetric(db: Db, id: number): Promise<void> {
  await writeTx(db, async (t) => {
    const metric = await find(t, id);
    if (metric.kind === "derived" || metric.system) throw new RuleError(`${metric.name} is built into the dashboard and cannot be deleted.`);
    const used = (await t.get<{ n: number }>("select count(*)::int as n from entries where metric_id = $1", [id]))!.n;
    if (used > 0) throw new RuleError(`${metric.name} has ${used} week${used === 1 ? "" : "s"} of data. Archive it instead (untick Active) so the history is kept.`);
    await t.run("delete from metrics where id = $1", [id]); // its overrides go with it
  });
}

function checkOverrideWeek(week: string): void {
  if (!isDate(week)) throw new RuleError("Choose the Monday of the week the target is for.");
  if (!isMonday(week)) throw new RuleError(`${week} is not a Monday. That week starts on Monday ${mondayOf(week)}.`);
}

/** Sets the target for one week (for example a higher bar for a peak week). Future weeks are allowed. */
export async function saveOverride(db: Db, metricId: number, week: string, target: number): Promise<void> {
  checkOverrideWeek(week);
  if (!Number.isFinite(target)) throw new RuleError("Target: enter a number.");
  if (target < 0) throw new RuleError("Target cannot be negative.");
  await writeTx(db, async (t) => {
    await find(t, metricId);
    await t.run(
      `insert into targets_override (metric_id, week_start, target) values ($1, $2, $3)
       on conflict (metric_id, week_start) do update set target = excluded.target`,
      [metricId, week, target],
    );
  });
}

export async function removeOverride(db: Db, metricId: number, week: string): Promise<void> {
  await writeTx(db, (t) => t.run("delete from targets_override where metric_id = $1 and week_start = $2", [metricId, week]));
}
