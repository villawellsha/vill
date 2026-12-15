import type { Db } from "@/lib/db-core";
import { suiteDb } from "@/lib/suite-core";
import { readSuiteConfig } from "@/lib/suite/config";
import { signedHeaders } from "@/lib/suite/signing";
import { defineSuite, type Suite } from "@/lib/suite/suite";
import type { SuiteApp, SuiteRuntime } from "@/lib/suite/types";

// Shared by the shop's suite tests: settings as a plain object (never
// process.env), a clock that stands still, and the neighbours replaced by a stub.

export const SECRET = "test-suite-secret-0123456789-abcdefghij";
export const SESSION_SECRET = "test-session-secret-0123456789-klmnopq";

export type Env = Record<string, string | undefined>;

/** Every neighbour has an address. */
export const linkedEnv = (extra: Env = {}): Env => ({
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
});

/** Secrets set, but no neighbour has an address: the shop stands alone (SPEC-07 test 15). */
export const aloneEnv = (): Env => ({ NODE_ENV: "test", SUITE_SECRET: SECRET, SUITE_SESSION_SECRET: SESSION_SECRET });

export type Call = { url: string; method: string; headers: Record<string, string>; body: string };

export function stubNetwork() {
  const calls: Call[] = [];
  let responder: (call: Call) => Response | Promise<Response> = () => json(200, { ok: true, duplicate: false });
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => void (headers[key] = value));
    const call = { url: String(input), method: init?.method ?? "GET", headers, body: typeof init?.body === "string" ? init.body : "" };
    calls.push(call);
    return responder(call);
  };
  return { calls, fetch: fake as typeof fetch, respond: (fn: typeof responder) => void (responder = fn) };
}
export type Network = ReturnType<typeof stubNetwork>;

export const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const NOW = new Date("2026-12-15T02:00:00.000Z"); // Tuesday 10:00 AM in Manila

export function runtimeOf(app: SuiteApp, env: Env, net?: Network, now: () => Date = () => NOW): SuiteRuntime {
  return { config: readSuiteConfig(app, env), fetch: net?.fetch, now };
}

/** The shop as a suite app on the test database; background work runs when `settle()` is awaited. */
export function shopSuite(db: () => Db, env: Env, net: Network, now: () => Date = () => NOW): { suite: Suite; settle: () => Promise<void> } {
  const background: Promise<unknown>[] = [];
  const suite = defineSuite({ app: "shop", version: "9.9.9", db: () => suiteDb(db()), env, fetch: net.fetch, now, schedule: (task) => void background.push(task()) });
  return {
    suite,
    settle: async () => {
      while (background.length) await background.shift();
    },
  };
}

/** A request signed the way a neighbour would sign it. */
export async function signedRequest(caller: SuiteApp, method: string, path: string, body = "", env: Env = linkedEnv(), now: () => Date = () => NOW): Promise<Request> {
  const headers = await signedHeaders(runtimeOf(caller, env, undefined, now), { method, path, body });
  return new Request(`https://shop.test${path}`, { method, headers, body: method === "GET" ? undefined : body });
}

export function envelope(type: string, payload: unknown, eventId = crypto.randomUUID(), source: SuiteApp = "stock") {
  return JSON.stringify({ event_id: eventId, source, type, created_at: NOW.toISOString(), payload });
}

export type OutboxRow = { id: number; target: string; type: string; payload: string; status: string };
export const outbox = (db: Db) => db.all<OutboxRow>("select id, target, type, payload, status from suite_outbox order by id");
