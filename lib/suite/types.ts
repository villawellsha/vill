// Shared types for the suite kit (SPEC-07). No runtime dependency on anything.

import type { SuiteConfig } from "./config";

/** The six apps, by the short names used in headers, events and env vars. */
export const SUITE_APPS = ["site", "hr", "shop", "book", "stock", "kpi"] as const;
export type SuiteApp = (typeof SUITE_APPS)[number];

export function isSuiteApp(value: unknown): value is SuiteApp {
  return typeof value === "string" && (SUITE_APPS as readonly string[]).includes(value);
}

/**
 * The only way the kit touches a database. Postgres SQL with $1, $2
 * placeholders. Each app adapts its own Db to this (they have the same shape).
 * `tx` must be BEGIN … COMMIT with ROLLBACK on throw; a nested call reuses the
 * outer transaction.
 */
export interface SuiteDb {
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
  tx<T>(fn: (db: SuiteDb) => Promise<T>): Promise<T>;
}

/** What every kit function needs besides a database: settings, and (for tests) a clock and a fetch. */
export interface SuiteRuntime {
  config: SuiteConfig;
  /** Defaults to the global fetch. Tests inject a stub here. */
  fetch?: typeof fetch;
  /** Defaults to the real clock. */
  now?: () => Date;
}

/** The body of POST /api/suite/events. */
export interface SuiteEnvelope {
  event_id: string;
  source: SuiteApp;
  type: string;
  created_at: string;
  payload: unknown;
}

/**
 * Thrown by an event handler for an event that can never be accepted (unknown
 * SKU, failed rule). The sender gets 422 with this reason, in plain words, and
 * does not retry. The reason is shown on the sender's status page: never put
 * personal details in it.
 */
export class SuiteReject extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = "SuiteReject";
    this.reason = reason;
  }
}

export function clockOf(rt: SuiteRuntime): Date {
  return rt.now ? rt.now() : new Date();
}

/** Cuts a text to a length that is safe to store and show. */
export function clip(text: string, max = 300): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
