import { cachedRead, suiteRead, type CachedRead } from "./cache";
import { readSuiteConfig } from "./config";
import { suiteFetch, type SuiteFetchInit, type SuiteFetchResult } from "./fetch";
import { guardSuiteRequest, type GuardResult } from "./guard";
import { drainOutbox, enqueueEvent, failedEventCount, type DrainOptions, type DrainResult, type NewEvent } from "./outbox";
import { createSessionValue, enterUrl, sessionFromRequest, verifySessionValue, type SuiteRole, type SuiteSession } from "./session";
import { loadIntegrationStatus, retryNow, sendTest, type IntegrationStatus } from "./status";
import type { SuiteApp, SuiteDb, SuiteRuntime } from "./types";

// One object per app that remembers the app's name, how to get its database
// and how to run something after the response. Each app creates it once in
// its own lib/suite-app.ts and imports it everywhere. It holds no data.

export interface SuiteSetup {
  /** This app's short name. */
  app: SuiteApp;
  /** Shown by /api/suite/health; usually the version from package.json. */
  version: string;
  /** The app's database behind the SuiteDb interface. Called on every use. */
  db: () => Promise<SuiteDb> | SuiteDb;
  /**
   * Runs a task after the response has been sent. In a Next app use
   * defineNextSuite (./next), which passes `after` from next/server.
   * The default starts the task at once without waiting for it.
   */
  schedule?: (task: () => Promise<unknown>) => void;
  /** For tests. Default process.env, read on every call. */
  env?: Record<string, string | undefined>;
  /** For tests. */
  fetch?: typeof fetch;
  /** For tests. */
  now?: () => Date;
}

export interface Suite {
  readonly app: SuiteApp;
  readonly version: string;
  db(): Promise<SuiteDb>;
  /** Settings, clock and fetch for the kit's plain functions. */
  runtime(): SuiteRuntime;
  /** Run after the response; errors are swallowed. */
  schedule(task: () => Promise<unknown>): void;
  /** Queue an event inside the caller's transaction. Null when the target's link is off. */
  enqueue(tx: SuiteDb, event: NewEvent): Promise<string | null>;
  /** Deliver what is due, now. Never throws. */
  drain(options?: DrainOptions): Promise<DrainResult>;
  /** Deliver what is due after the response has been sent. Call it right after a transaction that queued an event. */
  drainLater(): void;
  /** Signature check for a route handler under /api/suite/. */
  guard(request: Request, options: { allow: readonly SuiteApp[] }): Promise<GuardResult>;
  /** A signed request to a neighbour. Never throws. */
  fetch<T = unknown>(target: SuiteApp, path: string, init?: SuiteFetchInit): Promise<SuiteFetchResult<T>>;
  /** A signed GET with the last good answer as fallback. Never throws. */
  read<T>(target: SuiteApp, path: string, options?: { maxAgeMs?: number; validate?: (json: unknown) => boolean }): Promise<CachedRead<T>>;
  /** The same fallback around any fetcher. */
  cached<T>(key: string, fetcher: () => Promise<T | null | undefined>, options?: { maxAgeMs?: number }): Promise<CachedRead<T>>;
  /** The suite session carried by a request (works in middleware). */
  sessionFromRequest(request: Request): Promise<SuiteSession | null>;
  verifySession(value: string | null | undefined): Promise<SuiteSession | null>;
  createSession(who: { role: SuiteRole; name: string }): Promise<string>;
  /** Launcher tile link for one app; null when it has no address. */
  enterUrl(who: { role: SuiteRole; name: string; target: SuiteApp }): Promise<string | null>;
  /** For the red header banner. Never throws. */
  failedEvents(): Promise<number>;
  /** Data for the /integration page. Owner only: the app checks the role. */
  status(options?: { check?: boolean }): Promise<IntegrationStatus>;
  /** "Retry now" action body. Owner only. */
  retryNow(): ReturnType<typeof retryNow>;
  /** "Send test" action body. Owner only. */
  sendTest(target: unknown): ReturnType<typeof sendTest>;
}

export function defineSuite(setup: SuiteSetup): Suite {
  const runtime = (): SuiteRuntime => ({ config: readSuiteConfig(setup.app, setup.env ?? process.env), fetch: setup.fetch, now: setup.now });
  const db = async () => setup.db();
  const run = (task: () => Promise<unknown>) => {
    const safe = async () => {
      try {
        await task();
      } catch {
        console.error("suite: a background task failed (no data is logged).");
      }
    };
    try {
      if (setup.schedule) setup.schedule(safe);
      else void safe();
    } catch {
      // Outside a request there is nothing to run "after": do it now, unawaited.
      void safe();
    }
  };
  const drain = async (options?: DrainOptions) => {
    try {
      return await drainOutbox(await db(), runtime(), options);
    } catch {
      // The database could not be opened: nothing sent, nothing lost.
      return { enabled: true, sent: 0, deferred: 0, failed: 0, error: true };
    }
  };
  return {
    app: setup.app,
    version: setup.version,
    db,
    runtime,
    schedule: run,
    enqueue: (tx, event) => enqueueEvent(tx, event, runtime()),
    drain,
    drainLater: () => run(() => drain()),
    guard: (request, options) => guardSuiteRequest(request, options, runtime()),
    fetch: (target, path, init) => suiteFetch(runtime(), target, path, init),
    read: async (target, path, options) => {
      try {
        return await suiteRead(await db(), runtime(), target, path, options);
      } catch {
        return { data: null, asOf: null, stale: false };
      }
    },
    cached: async (key, fetcher, options) => {
      const rt = runtime();
      return cachedRead(await db(), key, fetcher, { maxAgeMs: options?.maxAgeMs, now: rt.now });
    },
    sessionFromRequest: (request) => sessionFromRequest(request, runtime()),
    verifySession: (value) => verifySessionValue(runtime(), value),
    createSession: (who) => createSessionValue(runtime(), who),
    enterUrl: (who) => enterUrl(runtime(), who),
    failedEvents: async () => {
      try {
        return await failedEventCount(await db());
      } catch {
        return 0;
      }
    },
    status: async (options) => loadIntegrationStatus(await db(), runtime(), options),
    retryNow: async () => retryNow(await db(), runtime()),
    sendTest: async (target) => sendTest(await db(), runtime(), target),
  };
}
