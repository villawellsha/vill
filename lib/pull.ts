import { RuleError, writeTx, type Db } from "./db-core";
import { addWeeks, isDate, isMonday, mondayOf, weekOfInstant } from "./kpi/weeks";
import { METRIC_SOURCE, SOURCE_APPS, SUITE_METRIC_DEFS, type SourceApp } from "./metric-defs";
import type { SuiteConfig } from "./suite/config";
import type { SuiteFetchResult } from "./suite/fetch";
import type { Suite } from "./suite/suite";

// SPEC-07 section 6.4: the dashboard pulls each week's figures from the
// booking, inventory, shop and HR apps. Nothing pushes.
//
// The rule that matters: a pull writes or replaces only entries whose source is
// "auto". A value typed by hand or imported from CSV is never overwritten; the
// automatic figure is kept beside it in auto_values so the entry page can show
// it and offer "Use automatic".

export { METRIC_SOURCE, SOURCE_APPS, SUITE_METRIC_DEFS, type SourceApp };

/** How each source app is named in a sentence. */
export const SOURCE_LABEL: Record<SourceApp, string> = { book: "booking system", stock: "inventory system", shop: "shop", hr: "HR system" };

export type PullSuite = Pick<Suite, "fetch" | "runtime">;

/** The source apps that have an address. With none, the dashboard stands alone and asks nobody. */
export function linkedSources(config: SuiteConfig): SourceApp[] {
  return SOURCE_APPS.filter((app) => config.urls[app] !== null);
}

const clock = (suite: PullSuite) => suite.runtime().now?.() ?? new Date();

/** The week (its Monday) that most recently ended in Manila. */
export function lastCompletedWeek(now: Date = new Date()): string {
  return addWeeks(weekOfInstant(now), -1);
}

/**
 * Creates the suite's seven metrics for the source apps that are linked. Safe
 * to run on every boot: existing keys are left exactly as they are. Returns
 * how many were added.
 */
export async function ensureSuiteMetrics(db: Db, config: SuiteConfig | null): Promise<number> {
  // Null = every source app, for the demo data.
  const linked: readonly SourceApp[] = config ? linkedSources(config) : SOURCE_APPS;
  const wanted = SUITE_METRIC_DEFS.filter((m) => linked.includes(METRIC_SOURCE[m.key]));
  if (wanted.length === 0) return 0;
  const have = new Set((await db.all<{ key: string }>("select key from metrics")).map((r) => r.key));
  const missing = wanted.filter((m) => !have.has(m.key));
  if (missing.length === 0) return 0;
  return writeTx(db, async (t) => {
    const top = (await t.get<{ top: number }>("select coalesce(max(sort), 0)::int as top from metrics"))?.top ?? 0;
    let added = 0;
    for (const [i, m] of missing.entries()) {
      const result = await t.run(
        `insert into metrics (key, name, help, unit, direction, category, kind, aggregation, placement, target, alarm_weeks, sort, system, source_app)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, false, $13) on conflict (key) do nothing`,
        [m.key, m.name, m.help, m.unit, m.direction, m.category, m.kind, m.aggregation, m.placement, m.target, m.alarm_weeks, top + (i + 1) * 10, METRIC_SOURCE[m.key]],
      );
      added += result.rowCount;
    }
    return added;
  });
}

export type PullOutcome = {
  app: SourceApp;
  status: "ok" | "failed";
  /** Plain words, ready to follow "No data for X this week: ". Null when the app answered. */
  reason: string | null;
  /** Entries written or replaced with source "auto". */
  written: number;
  /** Figures received for a metric whose hand-typed or imported entry was left alone. */
  kept: number;
};

type KpiAnswer = { week?: unknown; complete?: unknown; values?: unknown };

/** Why a request to a source app did not give usable figures, or null when it did. */
function failureReason(app: SourceApp, week: string, result: SuiteFetchResult<KpiAnswer>): string | null {
  const label = SOURCE_LABEL[app];
  if (!result.ok) {
    if (result.reason === "disabled") return "SUITE_SECRET is not set on the dashboard";
    if (result.reason === "timeout" || result.reason === "network") return `${label} did not answer`;
    if (result.reason === "http" && result.status === 401) return `${label} refused the request (check SUITE_SECRET and both clocks)`;
    if (result.reason === "http") return `${label} answered with an error (status ${result.status})`;
    return `${label} sent an answer that could not be read`;
  }
  const answer = result.json;
  if (!answer || typeof answer !== "object" || answer.week !== week || !answer.values || typeof answer.values !== "object" || Array.isArray(answer.values)) {
    return `${label} sent an answer that could not be read`;
  }
  // "complete" is false while the week is still running by the other app's clock.
  if (answer.complete !== true) return `${label} says the week is not finished yet`;
  return null;
}

function checkPastWeek(week: string, now: Date): void {
  if (!isDate(week)) throw new RuleError("Choose a week.");
  if (!isMonday(week)) throw new RuleError(`${week} is not a Monday. That week starts on Monday ${mondayOf(week)}.`);
  if (week >= weekOfInstant(now)) throw new RuleError(`The week of ${week} is not over yet. Automatic figures are fetched after a week ends.`);
}

/**
 * Asks the linked source apps (or just `apps`) for one completed week and
 * stores what they answer. The requests run side by side, outside any
 * transaction, 3 seconds each at most; a neighbour being down is an ordinary
 * outcome, never an error.
 */
export async function runPull(db: Db, suite: PullSuite, week: string, options: { apps?: readonly SourceApp[]; timeoutMs?: number } = {}): Promise<{ week: string; outcomes: PullOutcome[] }> {
  const now = clock(suite);
  checkPastWeek(week, now);
  const config = suite.runtime().config;
  const apps = linkedSources(config).filter((app) => !options.apps || options.apps.includes(app));
  if (apps.length === 0) return { week, outcomes: [] };
  await ensureSuiteMetrics(db, config);

  const answers = await Promise.all(
    apps.map(async (app) => ({ app, result: await suite.fetch<KpiAnswer>(app, `/api/suite/kpi?week=${week}`, { timeoutMs: options.timeoutMs }) })),
  );
  const at = clock(suite).toISOString();

  const outcomes = await writeTx(db, async (t) => {
    const metrics = new Map(
      (await t.all<{ id: number; key: string }>("select id, key from metrics where kind = 'entered' and active")).map((m) => [m.key, m.id]),
    );
    const out: PullOutcome[] = [];
    for (const { app, result } of answers) {
      const reason = failureReason(app, week, result);
      let written = 0;
      let kept = 0;
      if (reason === null && result.ok) {
        const values = result.json.values as Record<string, unknown>;
        // Only this app's own metrics, from the fixed list: an app cannot set another app's figure.
        for (const [key, source] of Object.entries(METRIC_SOURCE)) {
          const id = metrics.get(key);
          if (source !== app || id === undefined) continue;
          const value = Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined;
          if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
            await t.run(
              `insert into auto_values (metric_id, week_start, value, fetched_at) values ($1, $2, $3, $4)
               on conflict (metric_id, week_start) do update set value = excluded.value, fetched_at = excluded.fetched_at`,
              [id, week, value, at],
            );
            // The whole rule: only an "auto" entry is ever replaced.
            const changed = await t.run(
              `insert into entries (metric_id, week_start, value, source, updated_at) values ($1, $2, $3, 'auto', $4::timestamptz)
               on conflict (metric_id, week_start) do update set value = excluded.value, updated_at = excluded.updated_at
               where entries.source = 'auto'`,
              [id, week, value, at],
            );
            if (changed.rowCount > 0) written += 1;
            else kept += 1;
          } else {
            // Left out (or unusable): the figure is unknown, so it is missing, never zero.
            await t.run("delete from auto_values where metric_id = $1 and week_start = $2", [id, week]);
            await t.run("delete from entries where metric_id = $1 and week_start = $2 and source = 'auto'", [id, week]);
          }
        }
      }
      const status = reason === null ? "ok" : "failed";
      await t.run(
        `insert into suite_pulls (week, app, status, fetched_at, reason) values ($1, $2, $3, $4, $5)
         on conflict (week, app) do update set status = excluded.status, fetched_at = excluded.fetched_at, reason = excluded.reason`,
        [week, app, status, at, reason],
      );
      out.push({ app, status, reason, written, kept });
    }
    return out;
  });
  return { week, outcomes };
}

export type PullRow = { week: string; app: SourceApp; status: "ok" | "failed"; fetched_at: string; reason: string | null };

/** How the last pull of each app went for a week, in app-name order. */
export function pullsForWeek(db: Db, week: string): Promise<PullRow[]> {
  return db.all<PullRow>("select week, app, status, fetched_at, reason from suite_pulls where week = $1 order by app", [week]);
}

/**
 * The cron job (Monday 6:00 AM and 12:00 NN in Manila): pulls the week just
 * ended from every linked app that has not answered for it yet. So the first
 * run asks everyone and the second asks only those that failed.
 */
export async function runScheduledPull(db: Db, suite: PullSuite): Promise<{ week: string; outcomes: PullOutcome[] }> {
  const week = lastCompletedWeek(clock(suite));
  const done = new Set((await pullsForWeek(db, week)).filter((p) => p.status === "ok").map((p) => p.app));
  const apps = linkedSources(suite.runtime().config).filter((app) => !done.has(app));
  if (apps.length === 0) return { week, outcomes: [] };
  return runPull(db, suite, week, { apps });
}

/**
 * The lazy catch-up (SUITE-NOTES section 4): when the Owner opens the dashboard
 * or the entry page and a linked app has no pull recorded for the last
 * completed week, the pull is scheduled to run after the response. Returns
 * whether anything was scheduled. A recorded failure is not retried here.
 */
export async function scheduleMissedPull(db: Db, suite: PullSuite & { schedule?: Suite["schedule"] }, schedule?: (task: () => Promise<unknown>) => void): Promise<boolean> {
  const linked = linkedSources(suite.runtime().config);
  if (linked.length === 0) return false;
  const week = lastCompletedWeek(clock(suite));
  const recorded = new Set((await pullsForWeek(db, week)).map((p) => p.app));
  const apps = linked.filter((app) => !recorded.has(app));
  if (apps.length === 0) return false;
  const run = schedule ?? suite.schedule;
  if (!run) return false;
  run(() => runPull(db, suite, week, { apps }));
  return true;
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;

/** "Fetch now" on the entry page: any past week, every linked app, and a plain account of what happened. */
export async function fetchNow(db: Db, suite: PullSuite, week: string): Promise<{ ok: boolean; message: string }> {
  checkPastWeek(week, clock(suite));
  if (linkedSources(suite.runtime().config).length === 0) {
    return { ok: false, message: "No other system is linked to the dashboard, so there is nothing to fetch." };
  }
  const { outcomes } = await runPull(db, suite, week);
  const answered = outcomes.filter((o) => o.status === "ok");
  const values = answered.reduce((n, o) => n + o.written + o.kept, 0);
  const failures = outcomes.filter((o) => o.status === "failed").map((o) => sentence(o.reason ?? `${SOURCE_LABEL[o.app]} did not answer`));
  if (answered.length === 0) return { ok: false, message: ["Nothing could be fetched.", ...failures].join(" ") };
  const head = `${values} value${values === 1 ? "" : "s"} fetched from ${answered.length} system${answered.length === 1 ? "" : "s"}.`;
  return { ok: true, message: [head, ...failures].join(" ") };
}

/** "Use automatic": replaces one entry with the stored automatic figure. Returns that figure. */
export async function takeAutomatic(db: Db, week: string, key: string): Promise<number> {
  if (!isMonday(week)) throw new RuleError("Choose a week.");
  return writeTx(db, async (t) => {
    const row = await t.get<{ id: number; name: string; value: number | null; fetched_at: string | null }>(
      `select m.id, m.name, a.value, a.fetched_at from metrics m
       left join auto_values a on a.metric_id = m.id and a.week_start = $2
       where m.key = $1 and m.kind = 'entered' and m.active`,
      [key, week],
    );
    if (!row || row.value === null || row.fetched_at === null) throw new RuleError(`There is no automatic figure for ${row?.name ?? "that metric"} in that week.`);
    await t.run(
      `insert into entries (metric_id, week_start, value, source, updated_at) values ($1, $2, $3, 'auto', $4::timestamptz)
       on conflict (metric_id, week_start) do update set value = excluded.value, source = 'auto', updated_at = excluded.updated_at`,
      [row.id, week, row.value, row.fetched_at],
    );
    return Number(row.value);
  });
}

export type AutoInfo = {
  /** Where the stored entry came from; null when there is no entry. */
  source: "manual" | "csv" | "auto" | null;
  /** The latest automatic figure, whether or not it is the stored entry. */
  auto: { value: number; fetchedAt: string } | null;
};

/** For the entry page: per metric key, the entry's source and the automatic figure beside it. Keys with neither are absent. */
export async function weekAutoInfo(db: Db, week: string): Promise<Map<string, AutoInfo>> {
  const rows = await db.all<{ key: string; source: AutoInfo["source"]; value: number | null; fetched_at: string | null }>(
    `select m.key, e.source, a.value, a.fetched_at from metrics m
     left join entries e on e.metric_id = m.id and e.week_start = $1
     left join auto_values a on a.metric_id = m.id and a.week_start = $1
     where e.id is not null or a.metric_id is not null`,
    [week],
  );
  return new Map(rows.map((r) => [r.key, { source: r.source ?? null, auto: r.value !== null && r.fetched_at !== null ? { value: Number(r.value), fetchedAt: r.fetched_at } : null }]));
}

/** For the review: how many of the week's entered values were automatic. */
export async function autoCount(db: Db, week: string): Promise<{ auto: number; total: number }> {
  const row = await db.get<{ auto: number; total: number }>(
    "select count(*) filter (where source = 'auto')::int as auto, count(*)::int as total from entries where week_start = $1",
    [week],
  );
  return { auto: row?.auto ?? 0, total: row?.total ?? 0 };
}
