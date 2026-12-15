import { describeSecretProblem, neighbours } from "./config";
import { describeFailure, suiteFetch } from "./fetch";
import { drainOutbox, enqueueEvent, outboxCounts, retryFailed, type DrainResult } from "./outbox";
import { TEST_EVENT_TYPE } from "./inbox";
import { clockOf, isSuiteApp, type SuiteApp, type SuiteDb, type SuiteRuntime } from "./types";

// Data and action bodies for each app's /integration page (section 4.4).
// The page itself (JSX, styling) is written by each app. IMPORTANT: the page
// and both actions are Owner only; the app must check the role before calling
// anything here. Nothing in this file checks who is asking.

/** A neighbour's clock may differ by this much before the status page flags it (section 4.5). */
export const CLOCK_WARNING_SECONDS = 120;

export interface NeighbourCheck {
  ok: boolean;
  /** UTC ISO time of the check. */
  at: string;
  /** Plain words: "Answered (version 0.1.0)." or why it did not. */
  detail: string;
  /** Seconds between the neighbour's clock and ours; null when it did not answer. */
  skewSeconds: number | null;
  /** True when the clocks differ by more than 2 minutes: signatures will soon be refused. */
  clockWarning: boolean;
}

export interface NeighbourStatus {
  app: SuiteApp;
  url: string;
  /** Null = never checked. */
  lastCheck: NeighbourCheck | null;
}

export interface SentEvent {
  id: number;
  event_id: string;
  target: string;
  type: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  created_at: string;
  sent_at: string | null;
  next_try_at: string;
  last_error: string | null;
}

export interface ReceivedEvent {
  event_id: string;
  source: string;
  type: string;
  received_at: string;
  /** "ok" or "rejected: reason". */
  result: string;
}

export interface IntegrationStatus {
  app: SuiteApp;
  /** False = integration is off: every request is rejected and nothing is sent. Show `problems`. */
  enabled: boolean;
  /** Plain sentences about unusable settings. Empty when all is well. Contains no secret values. */
  problems: string[];
  neighbours: NeighbourStatus[];
  pending: number;
  failed: number;
  /** Newest first, at most 50. */
  sent: SentEvent[];
  /** Newest first, at most 50. */
  received: ReceivedEvent[];
}

interface CheckRow {
  app: string;
  ok: boolean;
  checked_at: string;
  detail: string;
  skew_seconds: number | null;
}

/**
 * Asks every neighbour's /api/suite/health, side by side (3 seconds at most),
 * and stores the answers in suite_checks. Never throws.
 */
export async function checkNeighbours(db: SuiteDb, rt: SuiteRuntime): Promise<void> {
  try {
    await Promise.all(
      neighbours(rt.config).map(async (app) => {
        const result = await suiteFetch<{ app?: unknown; version?: unknown; time?: unknown }>(rt, app, "/api/suite/health");
        const now = clockOf(rt);
        let ok = false;
        let detail: string;
        let skew: number | null = null;
        if (!result.ok) {
          detail = describeFailure(app, result);
        } else if (!result.json || result.json.app !== app) {
          detail = `The address answered, but not as ${app}. Check SUITE_URL_${app.toUpperCase()}.`;
        } else {
          ok = true;
          const version = typeof result.json.version === "string" ? result.json.version.slice(0, 40) : "unknown";
          detail = `Answered (version ${version}).`;
          const theirs = typeof result.json.time === "string" ? Date.parse(result.json.time) : NaN;
          if (!Number.isNaN(theirs)) skew = Math.round(Math.abs(theirs - now.getTime()) / 1000);
        }
        await db.run(
          `insert into suite_checks (app, ok, checked_at, detail, skew_seconds) values ($1, $2, $3, $4, $5)
           on conflict (app) do update set ok = excluded.ok, checked_at = excluded.checked_at, detail = excluded.detail, skew_seconds = excluded.skew_seconds`,
          [app, ok, now.toISOString(), detail, skew],
        );
      }),
    );
  } catch {
    console.error("suite: the neighbour check could not be stored.");
  }
}

/**
 * Everything the /integration page shows. With `check: true` the neighbours
 * are asked first (adds up to 3 seconds when one is down); without it the page
 * shows the stored result of the last check, which the app can refresh in the
 * background with `after(() => checkNeighbours(db, rt))`.
 */
export async function loadIntegrationStatus(db: SuiteDb, rt: SuiteRuntime, options: { check?: boolean } = {}): Promise<IntegrationStatus> {
  if (options.check) await checkNeighbours(db, rt);
  const config = rt.config;
  const problems: string[] = [];
  const main = describeSecretProblem("SUITE_SECRET", config.secretProblem);
  if (main) problems.push(`${main} This app refuses every request from the other apps and sends none.`);
  const session = describeSecretProblem("SUITE_SESSION_SECRET", config.sessionProblem);
  if (session) problems.push(`${session} Signing in through the launcher does not work here.`);
  if (!config.cronSecret) problems.push("CRON_SECRET is not set. The daily delivery run cannot call this app.");

  const [checks, counts, sent, received] = await Promise.all([
    db.all<CheckRow>("select app, ok, checked_at, detail, skew_seconds from suite_checks"),
    outboxCounts(db),
    db.all<SentEvent>("select id, event_id, target, type, status, attempts, created_at, sent_at, next_try_at, last_error from suite_outbox order by id desc limit 50"),
    db.all<ReceivedEvent>("select event_id, source, type, received_at, result from suite_inbox order by received_at desc, event_id limit 50"),
  ]);
  const byApp = new Map(checks.map((c) => [c.app, c]));
  return {
    app: config.app,
    enabled: config.secret !== null,
    problems,
    neighbours: neighbours(config).map((app) => {
      const c = byApp.get(app);
      return {
        app,
        url: config.urls[app] as string,
        lastCheck: c ? { ok: c.ok, at: c.checked_at, detail: c.detail, skewSeconds: c.skew_seconds, clockWarning: c.skew_seconds !== null && c.skew_seconds > CLOCK_WARNING_SECONDS } : null,
      };
    }),
    pending: counts.pending,
    failed: counts.failed,
    sent,
    received,
  };
}

/** Body of the "Retry now" server action. Owner only: check the role first. Never throws for a neighbour being down. */
export async function retryNow(db: SuiteDb, rt: SuiteRuntime): Promise<{ requeued: number; drain: DrainResult }> {
  const requeued = await retryFailed(db, rt);
  const drain = await drainOutbox(db, rt);
  return { requeued, drain };
}

/**
 * Body of the "Send test" server action. Owner only: check the role first.
 * Queues a `suite.test` event for one neighbour (every app accepts it and does
 * nothing with it), tries to deliver it at once and says in plain words what happened.
 */
export async function sendTest(db: SuiteDb, rt: SuiteRuntime, target: unknown): Promise<{ ok: boolean; message: string }> {
  if (!isSuiteApp(target) || target === rt.config.app) return { ok: false, message: "Choose one of the other apps." };
  if (!rt.config.urls[target]) return { ok: false, message: `No address is set for ${target}.` };
  if (!rt.config.secret) return { ok: false, message: "SUITE_SECRET is not set on this app, so nothing can be sent." };
  try {
    const eventId = await db.tx((t) => enqueueEvent(t, { target, type: TEST_EVENT_TYPE, payload: {} }, rt));
    await drainOutbox(db, rt, { only: target });
    const row = await db.get<{ status: string; attempts: number; last_error: string | null }>("select status, attempts, last_error from suite_outbox where event_id = $1", [eventId]);
    if (row?.status === "sent") return { ok: true, message: `${target} received the test.` };
    if (row?.attempts === 0) return { ok: false, message: `The test is waiting behind earlier events for ${target}. It will go when they do.` };
    return { ok: false, message: row?.last_error ?? `${target} did not confirm the test.` };
  } catch {
    return { ok: false, message: "The test could not be queued." };
  }
}
