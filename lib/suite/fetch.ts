import { signedHeaders } from "./signing";
import type { SuiteApp, SuiteRuntime } from "./types";

/** Section 4.3: reads give up after 3 seconds. */
export const SUITE_TIMEOUT_MS = 3000;

export type SuiteFetchFailure =
  /** The target has no SUITE_URL_*: that link is switched off. No request was made. */
  | "off"
  /** SUITE_SECRET is unusable. No request was made. */
  | "disabled"
  | "timeout"
  | "network"
  /** The neighbour answered with a status outside 200-299. */
  | "http"
  /** A 2xx answer that is not JSON (for example a login page from a proxy). */
  | "bad_json";

export type SuiteFetchResult<T = unknown> =
  | { ok: true; status: number; json: T }
  | { ok: false; status: number | null; reason: SuiteFetchFailure; json?: unknown };

export interface SuiteFetchInit {
  method?: "GET" | "POST";
  /** Raw JSON text. It is signed exactly as given. */
  body?: string;
  timeoutMs?: number;
}

/**
 * A signed request to a neighbour. NEVER throws and never logs: a neighbour
 * being down is an ordinary result (`ok: false`), so a page can carry on.
 * `path` is the path with query string, starting with "/api/suite/".
 */
export async function suiteFetch<T = unknown>(rt: SuiteRuntime, target: SuiteApp, path: string, init: SuiteFetchInit = {}): Promise<SuiteFetchResult<T>> {
  const base = rt.config.urls[target];
  if (!base) return { ok: false, status: null, reason: "off" };
  if (!rt.config.secret) return { ok: false, status: null, reason: "disabled" };
  const method = init.method ?? "GET";
  const body = method === "GET" ? "" : (init.body ?? "");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Sign the path exactly as the receiver will see it after URL parsing.
    const url = new URL(base + path);
    const headers: Record<string, string> = { ...(await signedHeaders(rt, { method, path: url.pathname + url.search, body })), accept: "application/json" };
    if (method !== "GET") headers["content-type"] = "application/json";
    const bypass = rt.config.bypass[target];
    if (bypass) headers["x-vercel-protection-bypass"] = bypass;

    const doFetch = rt.fetch ?? fetch;
    const request = (async (): Promise<SuiteFetchResult<T>> => {
      const response = await doFetch(url.toString(), {
        method,
        headers,
        body: method === "GET" ? undefined : body,
        signal: controller.signal,
        // Never follow a redirect: the signature and bypass value must not travel to another address.
        redirect: "manual",
        cache: "no-store",
      });
      const text = await response.text();
      let json: unknown;
      let parsed = false;
      try {
        json = JSON.parse(text);
        parsed = true;
      } catch {
        // Not JSON.
      }
      if (response.status < 200 || response.status > 299) return { ok: false, status: response.status, reason: "http", json: parsed ? json : undefined };
      if (!parsed) return { ok: false, status: response.status, reason: "bad_json" };
      return { ok: true, status: response.status, json: json as T };
    })();
    // The race covers a fetch that ignores the abort signal.
    const timeout = new Promise<SuiteFetchResult<T>>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve({ ok: false, status: null, reason: "timeout" });
      }, init.timeoutMs ?? SUITE_TIMEOUT_MS);
    });
    request.catch(() => {}); // a late failure after the timeout must not become an unhandled rejection
    return await Promise.race([request, timeout]);
  } catch (error) {
    const aborted = controller.signal.aborted || (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"));
    return { ok: false, status: null, reason: aborted ? "timeout" : "network" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Plain words for a failed request, for status pages and `last_error`. Contains no secret and no body. */
export function describeFailure(target: SuiteApp, result: Extract<SuiteFetchResult, { ok: false }>): string {
  switch (result.reason) {
    case "off":
      return `No address is set for ${target}.`;
    case "disabled":
      return "SUITE_SECRET is not set on this app.";
    case "timeout":
      return `${target} did not answer in time.`;
    case "network":
      return `${target} could not be reached.`;
    case "bad_json":
      return `${target} answered with something that is not JSON (status ${result.status}).`;
    case "http":
      if (result.status === 401) return `${target} refused the signature (status 401). Check SUITE_SECRET and both clocks.`;
      return `${target} answered with status ${result.status}.`;
  }
}
