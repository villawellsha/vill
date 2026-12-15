import { describeFailure, suiteFetch } from "./fetch";
import { clip, clockOf, isSuiteApp, type SuiteApp, type SuiteDb, type SuiteEnvelope, type SuiteRuntime } from "./types";

// SPEC-07 section 4.2, sending side, as changed by SUITE-NOTES section 2:
// there is no timer. drainOutbox() is called after a commit (through after()),
// by the daily cron, and whenever the app receives a signed request.

const MINUTE = 60_000;
/** Wait after the 1st, 2nd, 3rd and 4th failure; every later failure waits 6 hours. */
const RETRY_MINUTES = [1, 5, 15, 60];
const LATER_RETRY_MINUTES = 6 * 60;
/** An event not delivered within 7 days is marked failed. */
export const OUTBOX_EXPIRY_MS = 7 * 24 * 60 * MINUTE;
/**
 * How long one drain may hold an event before another drain may take it. Far
 * longer than the 3-second request, so two drains never send the same event at
 * the same moment; short enough that an event claimed by a function that died
 * is picked up again soon. (A double send would be harmless: the inbox drops it.)
 */
const CLAIM_MS = 30_000;

export function retryDelayMs(failures: number): number {
  return (RETRY_MINUTES[failures - 1] ?? LATER_RETRY_MINUTES) * MINUTE;
}

export interface NewEvent {
  target: SuiteApp;
  /** For example "booking.confirmed". */
  type: string;
  /** Must be JSON-serialisable. Follow SUITE-CONTRACT.md exactly; no personal details. */
  payload: unknown;
}

/**
 * Queues an event. Call it with the transaction that makes the change, so the
 * event exists exactly when the change does:
 *
 *   await writeTx(db, async (t) => {
 *     await confirmBooking(t, code);
 *     await enqueueEvent(t, { target: "stock", type: "booking.confirmed", payload }, rt);
 *   });
 *   after(() => drainOutbox(db, rt));
 *
 * Returns the event id, or null when the target has no SUITE_URL_* (that link
 * is switched off, so nothing is queued).
 */
export async function enqueueEvent(tx: SuiteDb, event: NewEvent, rt: SuiteRuntime): Promise<string | null> {
  if (!isSuiteApp(event.target) || event.target === rt.config.app) throw new Error("enqueueEvent: target must be another suite app.");
  if (!event.type || event.type.length > 100) throw new Error("enqueueEvent: type is required.");
  if (!rt.config.urls[event.target]) return null;
  const payload = JSON.stringify(event.payload ?? null);
  const now = clockOf(rt);
  const eventId = crypto.randomUUID();
  await tx.run(
    `insert into suite_outbox (event_id, target, type, payload, status, attempts, next_try_at, expires_at, created_at)
     values ($1, $2, $3, $4, 'pending', 0, $5, $6, $5)`,
    [eventId, event.target, event.type, payload, now.toISOString(), new Date(now.getTime() + OUTBOX_EXPIRY_MS).toISOString()],
  );
  return eventId;
}

export interface DrainResult {
  /** False while SUITE_SECRET is unusable: nothing was sent. */
  enabled: boolean;
  /** Delivered in this run. */
  sent: number;
  /** Tried, not delivered, will be tried again later. */
  deferred: number;
  /** Marked failed in this run (422 from the receiver, or 7 days old). */
  failed: number;
  /** True when the drain itself hit an unexpected error (it never throws). */
  error: boolean;
}

export interface DrainOptions {
  /** Only this target. */
  only?: SuiteApp;
  /** Most events sent to one target in one run. Default 25. */
  maxPerTarget?: number;
  /** Stop starting new sends after this long. Default 20 seconds. */
  budgetMs?: number;
  /** Per request. Default 3 seconds. */
  timeoutMs?: number;
}

interface Claimed {
  id: number;
  event_id: string;
  type: string;
  payload: string;
  attempts: number;
  created_at: string;
  expires_at: string;
}

/**
 * Takes the oldest undelivered event for one target, if it is due and nobody
 * else holds it. Only ever the oldest: that is what keeps a target's events in
 * order. A short transaction; the HTTP request happens after it commits, so no
 * transaction (and no database connection) is held while a neighbour is slow.
 */
function claimNext(db: SuiteDb, target: SuiteApp, now: Date): Promise<Claimed | null> {
  const nowIso = now.toISOString();
  return db.tx(async (t) => {
    const head = await t.get<{ id: number }>("select id from suite_outbox where target = $1 and status = 'pending' order by id limit 1", [target]);
    if (!head) return null;
    const row = await t.get<Claimed>(
      `select id, event_id, type, payload, attempts, created_at, expires_at from suite_outbox
       where id = $1 and status = 'pending' and next_try_at <= $2 and (claimed_until is null or claimed_until <= $2)
       for update skip locked`,
      [head.id, nowIso],
    );
    if (!row) return null;
    await t.run("update suite_outbox set claimed_until = $2 where id = $1", [row.id, new Date(now.getTime() + CLAIM_MS).toISOString()]);
    return row;
  });
}

type Outcome = "sent" | "deferred" | "failed";

async function deliver(db: SuiteDb, rt: SuiteRuntime, target: SuiteApp, row: Claimed, timeoutMs: number | undefined): Promise<Outcome> {
  let payload: unknown = null;
  try {
    payload = JSON.parse(row.payload);
  } catch {
    // Stored by enqueueEvent, so always valid; kept null otherwise.
  }
  const envelope: SuiteEnvelope = { event_id: row.event_id, source: rt.config.app, type: row.type, created_at: row.created_at, payload };
  const result = await suiteFetch<{ ok?: unknown }>(rt, target, "/api/suite/events", { method: "POST", body: JSON.stringify(envelope), timeoutMs });
  const now = clockOf(rt);
  const attempts = row.attempts + 1;

  if (result.ok && result.json && result.json.ok === true) {
    await db.run("update suite_outbox set status = 'sent', attempts = $2, sent_at = $3, last_error = null, claimed_until = null where id = $1", [row.id, attempts, now.toISOString()]);
    return "sent";
  }
  if (!result.ok && result.status === 422) {
    // The receiver can never accept this event: fail at once, no retry.
    const body = result.json as { reason?: unknown } | undefined;
    const reason = body && typeof body.reason === "string" && body.reason.trim() ? clip(body.reason.trim()) : `${target} rejected the event.`;
    await db.run("update suite_outbox set status = 'failed', attempts = $2, last_error = $3, claimed_until = null where id = $1", [row.id, attempts, reason]);
    return "failed";
  }
  const problem = result.ok ? `${target} answered without confirming the event.` : describeFailure(target, result);
  if (now.toISOString() >= row.expires_at) {
    await db.run("update suite_outbox set status = 'failed', attempts = $2, last_error = $3, claimed_until = null where id = $1", [row.id, attempts, `Not delivered within 7 days. ${problem}`]);
    return "failed";
  }
  await db.run("update suite_outbox set attempts = $2, next_try_at = $3, last_error = $4, claimed_until = null where id = $1", [
    row.id,
    attempts,
    new Date(now.getTime() + retryDelayMs(attempts)).toISOString(),
    problem,
  ]);
  return "deferred";
}

/**
 * Sends what is due. Safe to call from anywhere, any number of times, from
 * several serverless instances at once. Never throws and logs no event data.
 * Targets are handled side by side, so a slow or dead neighbour does not hold
 * back the others; within one target, events go strictly oldest first and a
 * failure stops that target for this run.
 */
export async function drainOutbox(db: SuiteDb, rt: SuiteRuntime, options: DrainOptions = {}): Promise<DrainResult> {
  const result: DrainResult = { enabled: rt.config.secret !== null, sent: 0, deferred: 0, failed: 0, error: false };
  if (!result.enabled) return result;
  try {
    const nowIso = clockOf(rt).toISOString();
    // Events that have waited 7 days without being delivered.
    const expired = await db.run(
      `update suite_outbox set status = 'failed', claimed_until = null,
         last_error = 'Not delivered within 7 days.' || coalesce(' ' || last_error, '')
       where status = 'pending' and expires_at <= $1 and (claimed_until is null or claimed_until <= $1)`,
      [nowIso],
    );
    result.failed += expired.rowCount;

    const due = await db.all<{ target: string }>("select distinct target from suite_outbox where status = 'pending' and next_try_at <= $1", [nowIso]);
    const targets = due.map((r) => r.target).filter((t): t is SuiteApp => isSuiteApp(t) && rt.config.urls[t] !== null && (!options.only || options.only === t));
    const deadline = Date.now() + (options.budgetMs ?? 20_000);
    const max = options.maxPerTarget ?? 25;

    await Promise.all(
      targets.map(async (target) => {
        try {
          for (let i = 0; i < max && Date.now() < deadline; i++) {
            const row = await claimNext(db, target, clockOf(rt));
            if (!row) return;
            const outcome = await deliver(db, rt, target, row, options.timeoutMs);
            result[outcome] += 1;
            if (outcome === "deferred") return; // this target is stuck: nothing overtakes the stuck event
          }
        } catch {
          result.error = true;
        }
      }),
    );
  } catch {
    result.error = true;
  }
  if (result.error) console.error("suite: the outbox drain hit an unexpected error (no event data is logged).");
  return result;
}

/**
 * "Retry now": puts failed events back in the queue with a fresh 7-day life,
 * and makes waiting events due at once. Returns how many failed events were
 * re-queued. Call drainOutbox afterwards. Note that a re-queued event keeps its
 * place in the order, so it is sent before newer waiting events for its target.
 */
export async function retryFailed(db: SuiteDb, rt: SuiteRuntime, options: { target?: SuiteApp } = {}): Promise<number> {
  const now = clockOf(rt);
  const nowIso = now.toISOString();
  const expires = new Date(now.getTime() + OUTBOX_EXPIRY_MS).toISOString();
  return db.tx(async (t) => {
    const requeued = await t.run(
      `update suite_outbox set status = 'pending', attempts = 0, next_try_at = $1, expires_at = $2, claimed_until = null
       where status = 'failed' and ($3::text is null or target = $3)`,
      [nowIso, expires, options.target ?? null],
    );
    await t.run("update suite_outbox set next_try_at = $1 where status = 'pending' and next_try_at > $1 and ($2::text is null or target = $2)", [nowIso, options.target ?? null]);
    return requeued.rowCount;
  });
}

export interface OutboxCounts {
  pending: number;
  failed: number;
}

export async function outboxCounts(db: SuiteDb): Promise<OutboxCounts> {
  const row = await db.get<OutboxCounts>(
    `select count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'failed')::int as failed from suite_outbox`,
  );
  return { pending: row?.pending ?? 0, failed: row?.failed ?? 0 };
}

/**
 * For the red banner in the app's header (section 4.4). Never throws: if the
 * count cannot be read the banner simply stays hidden.
 */
export async function failedEventCount(db: SuiteDb): Promise<number> {
  try {
    return (await db.get<{ n: number }>("select count(*)::int as n from suite_outbox where status = 'failed'"))?.n ?? 0;
  } catch {
    return 0;
  }
}
