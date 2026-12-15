import type { Db } from "@/lib/db-core";
import { suiteDb } from "@/lib/suite-db";
import { defineSuite, type Suite } from "@/lib/suite/suite";
import { freshDb } from "./helpers";

// Shared by the SPEC-07 tests: the app's in-memory database with the suite
// tables emptied, a clock that only moves when told to, and the four source
// apps replaced by an injected fetch. Nothing here touches the network.

export const SECRET = "test-suite-secret-0123456789-abcdefghij";
export const SESSION_SECRET = "test-session-secret-0123456789-klmnopq";

export type Env = Record<string, string | undefined>;

/** Every link on. Pass `undefined` for a key to switch that one off. */
export function suiteEnv(extra: Env = {}): Env {
  return {
    NODE_ENV: "test",
    SUITE_SECRET: SECRET,
    SUITE_SESSION_SECRET: SESSION_SECRET,
    SUITE_URL_HR: "https://hr.test",
    SUITE_URL_SHOP: "https://shop.test",
    SUITE_URL_BOOK: "https://book.test",
    SUITE_URL_STOCK: "https://stock.test",
    SUITE_URL_KPI: "https://kpi.test",
    SUITE_OWNER_PASSWORD: "owner-pass",
    SUITE_MANAGER_PASSWORD: "manager-pass",
    SUITE_STAFF_PASSWORD: "staff-pass",
    ...extra,
  };
}

/** No SUITE_URL_* at all: the app stands alone. */
export const ALONE: Env = { NODE_ENV: "test", SUITE_SECRET: SECRET, SUITE_SESSION_SECRET: SESSION_SECRET };

export async function suiteFreshDb(): Promise<Db> {
  const db = await freshDb();
  await db.run("truncate suite_outbox, suite_inbox, suite_nonces, suite_cache, suite_checks, suite_pulls, auto_values restart identity");
  return db;
}

export interface Clock {
  now: () => Date;
  set: (iso: string) => void;
  advance: (ms: number) => void;
}

/** Tuesday 15 December 2026, 10:00 AM in Manila. The last completed week is 7–13 December. */
export function makeClock(start = "2026-12-15T02:00:00.000Z"): Clock {
  let t = Date.parse(start);
  return { now: () => new Date(t), set: (iso) => void (t = Date.parse(iso)), advance: (ms) => void (t += ms) };
}

export interface Call {
  url: string;
  app: string;
  path: string;
  headers: Record<string, string>;
}

type Answer = Response | "down" | unknown;

export interface Network {
  calls: Call[];
  fetch: typeof fetch;
  /** What an app answers: a JSON body (200), a Response, or "down" (the connection fails). */
  answer: (app: string, fn: (call: Call) => Answer) => void;
}

export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The neighbours. An app with no answer set is down. */
export function stubNetwork(): Network {
  const calls: Call[] = [];
  const answers = new Map<string, (call: Call) => Answer>();
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => void (headers[key] = value));
    const call: Call = { url: url.toString(), app: url.hostname.replace(".test", ""), path: url.pathname + url.search, headers };
    calls.push(call);
    const answer = (await answers.get(call.app)?.(call)) ?? "down";
    if (answer === "down") throw new TypeError("fetch failed");
    return answer instanceof Response ? answer : json(200, answer);
  };
  return { calls, fetch: fake as typeof fetch, answer: (app, fn) => void answers.set(app, fn) };
}

export function testSuite(db: Db, env: Env, net: Network, clock: Clock): Suite {
  return defineSuite({ app: "kpi", version: "test", db: () => suiteDb(db), env, fetch: net.fetch, now: clock.now });
}

export const entriesOf = (db: Db, week: string) =>
  db.all<{ key: string; value: number; source: string }>(
    "select m.key, e.value, e.source from entries e join metrics m on m.id = e.metric_id where e.week_start = $1 order by m.key",
    [week],
  );
