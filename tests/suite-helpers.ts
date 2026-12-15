import { vi } from "vitest";
import type { Db } from "@/lib/db-core";
import { readSuiteConfig } from "@/lib/suite/config";
import { base64UrlEncode, hmacHex } from "@/lib/suite/crypto";
import { signedHeaders } from "@/lib/suite/signing";
import { createSessionValue, SUITE_SESSION_COOKIE, type SuiteRole } from "@/lib/suite/session";
import type { SuiteApp } from "@/lib/suite/types";

// Helpers for the SPEC-07 tests. The neighbours are never real: either the
// suite is switched off, or `fetch` is replaced by a stub.

export const SUITE_SECRET = "test-suite-secret-0123456789-abcdefghij";
export const SUITE_SESSION_SECRET = "test-session-secret-0123456789-klmnopq";
export const OWN_SECRET = "own-session-secret-for-tests";

export const SUITE_URLS = {
  SUITE_URL_SITE: "https://site.test",
  SUITE_URL_HR: "https://hr.test",
  SUITE_URL_SHOP: "https://shop.test",
  SUITE_URL_BOOK: "https://book.test",
  SUITE_URL_STOCK: "https://stock.test",
  SUITE_URL_KPI: "https://kpi.test",
};

/** Sets the suite variables for one test. `urls: false` leaves every SUITE_URL_* unset (standing alone). */
export function suiteEnv(options: { urls?: boolean | Partial<typeof SUITE_URLS>; secrets?: boolean } = {}) {
  vi.unstubAllEnvs();
  for (const name of Object.keys(SUITE_URLS)) vi.stubEnv(name, "");
  vi.stubEnv("ADMIN_PASSWORD", "own-password");
  vi.stubEnv("SESSION_SECRET", OWN_SECRET);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://book.test");
  if (options.secrets !== false) {
    vi.stubEnv("SUITE_SECRET", SUITE_SECRET);
    vi.stubEnv("SUITE_SESSION_SECRET", SUITE_SESSION_SECRET);
  } else {
    vi.stubEnv("SUITE_SECRET", "");
    vi.stubEnv("SUITE_SESSION_SECRET", "");
  }
  const urls = options.urls === false ? {} : options.urls === true || options.urls === undefined ? SUITE_URLS : options.urls;
  for (const [name, value] of Object.entries(urls)) vi.stubEnv(name, value as string);
}

export const rt = (now?: () => Date) => ({ config: readSuiteConfig("book"), now });

/** A suite session cookie value, as the enter route would set it. */
export function sessionCookie(role: SuiteRole, name = "Liza B.", now?: () => Date): Promise<string> {
  return createSessionValue(rt(now), { role, name });
}

/** A value signed with any secret and any payload, for the cookies that must be refused. */
export async function forgedCookie(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = base64UrlEncode(JSON.stringify(payload));
  return `${body}.${await hmacHex(secret, body)}`;
}

export const cookieHeader = (value: string) => `${SUITE_SESSION_COOKIE}=${value}`;

/** A request signed as a neighbour would sign it. */
export async function signedRequest(caller: SuiteApp, method: "GET" | "POST", path: string, body = "", secret = SUITE_SECRET): Promise<Request> {
  const config = { ...readSuiteConfig(caller), secret };
  const headers = await signedHeaders({ config }, { method, path, body });
  return new Request(`https://book.test${path}`, { method, headers: { ...headers, "content-type": "application/json" }, body: method === "GET" ? undefined : body });
}

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** Replaces the global fetch. Every call is recorded; `respond` decides the answer. */
export function stubFetch(respond: (call: Call) => Response | Promise<Response> = () => json(200, { ok: true, duplicate: false })) {
  const calls: Call[] = [];
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => void (headers[key] = value));
    const call = { url: String(input), method: init?.method ?? "GET", headers, body: typeof init?.body === "string" ? init.body : "" };
    calls.push(call);
    return respond(call);
  };
  vi.stubGlobal("fetch", fake);
  return calls;
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export type OutboxRow = { id: number; target: string; type: string; payload: string; status: string };

export function outbox(db: Db): Promise<OutboxRow[]> {
  return db.all<OutboxRow>("select id, target, type, payload, status from suite_outbox order by id");
}

/** Every key and every string value anywhere inside a JSON value, for the privacy checks. */
export function everything(value: unknown, out: { keys: string[]; strings: string[] } = { keys: [], strings: [] }) {
  if (typeof value === "string") out.strings.push(value);
  else if (Array.isArray(value)) for (const item of value) everything(item, out);
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      out.keys.push(key);
      everything(inner, out);
    }
  }
  return out;
}
