import { PGlite, type Transaction } from "@electric-sql/pglite";
import { readSuiteConfig } from "../config";
import { SUITE_SCHEMA } from "../schema";
import type { SuiteApp, SuiteDb, SuiteRuntime } from "../types";

// Shared by the kit's tests: an in-memory Postgres (PGlite) behind the SuiteDb
// interface, a clock that only moves when told to, and a stand-in for the
// neighbouring apps (an injected fetch). Nothing here touches the network.

export const SECRET = "test-suite-secret-0123456789-abcdefghij";
export const SESSION_SECRET = "test-session-secret-0123456789-klmnopq";

export type Env = Record<string, string | undefined>;

export function testEnv(extra: Env = {}): Env {
  return {
    NODE_ENV: "test",
    SUITE_SECRET: SECRET,
    SUITE_SESSION_SECRET: SESSION_SECRET,
    SUITE_URL_SITE: "https://site.test",
    SUITE_URL_HR: "https://hr.test",
    SUITE_URL_SHOP: "https://shop.test",
    SUITE_URL_BOOK: "https://book.test",
    SUITE_URL_STOCK: "https://stock.test",
    SUITE_URL_KPI: "https://kpi.test",
    ...extra,
  };
}

export interface Clock {
  now: () => Date;
  advance: (ms: number) => void;
}

export function makeClock(start = "2026-12-15T02:00:00.000Z"): Clock {
  let t = Date.parse(start);
  return { now: () => new Date(t), advance: (ms) => void (t += ms) };
}

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

export interface Network {
  calls: Call[];
  fetch: typeof fetch;
  /** Replace how the stubbed neighbours answer. */
  respond: (fn: (call: Call) => Response | Promise<Response>) => void;
}

export function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** The neighbours. By default every one accepts every event. */
export function stubNetwork(): Network {
  const calls: Call[] = [];
  let responder: (call: Call) => Response | Promise<Response> = () => jsonResponse(200, { ok: true, duplicate: false });
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => void (headers[key] = value));
    const call: Call = { url: String(input), method: init?.method ?? "GET", headers, body: typeof init?.body === "string" ? init.body : "" };
    calls.push(call);
    return responder(call);
  };
  return { calls, fetch: fake as typeof fetch, respond: (fn) => void (responder = fn) };
}

export function runtime(app: SuiteApp, clock: Clock, net?: Network, extra: Env = {}): SuiteRuntime {
  return { config: readSuiteConfig(app, testEnv(extra)), now: clock.now, fetch: net?.fetch };
}

type Queryable = Pick<PGlite | Transaction, "query">;

function wrap(q: Queryable, begin: (<T>(fn: (db: SuiteDb) => Promise<T>) => Promise<T>) | null): SuiteDb {
  const db: SuiteDb = {
    async all<T>(sql: string, params: unknown[] = []) {
      return (await q.query<T>(sql, params)).rows;
    },
    async get<T>(sql: string, params: unknown[] = []) {
      return (await q.query<T>(sql, params)).rows[0];
    },
    async run(sql: string, params: unknown[] = []) {
      return { rowCount: (await q.query(sql, params)).affectedRows ?? 0 };
    },
    tx<T>(fn: (db: SuiteDb) => Promise<T>) {
      return begin ? begin(fn) : fn(db);
    },
  };
  return db;
}

export type TestDb = SuiteDb & { close(): Promise<void>; reset(): Promise<void> };

/** A new in-memory database with the kit's tables plus one table standing in for the app's own data. */
export async function freshDb(): Promise<TestDb> {
  const pg = new PGlite();
  await pg.waitReady;
  const db = wrap(pg, (fn) => pg.transaction((tx) => fn(wrap(tx, null))) as Promise<never>);
  for (const statement of SUITE_SCHEMA) await db.run(statement);
  await db.run("create table app_things (id integer generated always as identity primary key, label text not null)");
  return {
    ...db,
    close: () => pg.close(),
    async reset() {
      await db.run("truncate suite_outbox, suite_inbox, suite_nonces, suite_cache, suite_checks, app_things restart identity");
    },
  };
}

export async function things(db: SuiteDb): Promise<string[]> {
  return (await db.all<{ label: string }>("select label from app_things order by id")).map((r) => r.label);
}

export interface OutboxRow {
  id: number;
  event_id: string;
  target: string;
  type: string;
  status: string;
  attempts: number;
  next_try_at: string;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
}

export function outbox(db: SuiteDb): Promise<OutboxRow[]> {
  return db.all<OutboxRow>("select id, event_id, target, type, status, attempts, next_try_at, last_error, created_at, sent_at from suite_outbox order by id");
}
