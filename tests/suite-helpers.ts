// Shared by the SPEC-07 tests: a suite runtime with every neighbour configured
// and a stand-in network, the kit's delivery run, and signed test requests.
import type { Db } from "@/lib/db-core";
import { readSuiteConfig } from "@/lib/suite/config";
import { drainOutbox } from "@/lib/suite/outbox";
import { signedHeaders } from "@/lib/suite/signing";
import type { SuiteApp, SuiteRuntime } from "@/lib/suite/types";
import { suiteDb } from "@/lib/suite-link";

export const SUITE_SECRET = "test-suite-secret-0123456789-abcdefghij";
export const SUITE_SESSION_SECRET = "test-session-secret-0123456789-klmnopq";

export const SUITE_ENV: Record<string, string> = {
  SUITE_SECRET,
  SUITE_SESSION_SECRET,
  SUITE_URL_SITE: "https://site.test",
  SUITE_URL_HR: "https://hr.test",
  SUITE_URL_SHOP: "https://shop.test",
  SUITE_URL_BOOK: "https://book.test",
  SUITE_URL_STOCK: "https://stock.test",
  SUITE_URL_KPI: "https://kpi.test",
};

export type Call = { url: string; method: string; body: string };

/** The neighbours, replaced by a function. By default every one answers 200. */
export function network(respond: (call: Call) => Response | Promise<Response> = () => json(200, { ok: true, duplicate: false })) {
  const calls: Call[] = [];
  let responder = respond;
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const call = { url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" };
    calls.push(call);
    return responder(call);
  };
  return { calls, fetch: fake as typeof fetch, respond: (fn: typeof respond) => void (responder = fn) };
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function runtime(net?: { fetch: typeof fetch }, env: Record<string, string | undefined> = SUITE_ENV, app: SuiteApp = "stock"): SuiteRuntime {
  return { config: readSuiteConfig(app, { NODE_ENV: "test", ...env }), fetch: net?.fetch };
}

export type OutboxRow = { id: number; target: string; type: string; payload: string; status: string };
export const outbox = (db: Db) => db.all<OutboxRow>("select id, target, type, payload, status from suite_outbox order by id");
export const drain = (db: Db, rt: SuiteRuntime) => drainOutbox(suiteDb(db), rt);

/** A request signed the way a neighbour would sign it. */
export async function signedRequest(from: SuiteApp, method: string, pathWithQuery: string, body?: unknown): Promise<Request> {
  const text = body === undefined ? "" : JSON.stringify(body);
  const headers = await signedHeaders(runtime(undefined, SUITE_ENV, from), { method, path: pathWithQuery, body: text });
  return new Request(`https://stock.test${pathWithQuery}`, { method, headers: { ...headers, "content-type": "application/json" }, body: method === "GET" ? undefined : text });
}

let counter = 0;
/** The body of POST /api/suite/events. */
export function envelope(source: SuiteApp, type: string, payload: unknown, eventId?: string) {
  counter += 1;
  return { event_id: eventId ?? `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`, source, type, created_at: new Date().toISOString(), payload };
}
