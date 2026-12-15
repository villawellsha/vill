import { unauthorized, badRequest } from "./http";
import { HEADER_APP, HEADER_SIGNATURE, HEADER_TIMESTAMP, verifySignature } from "./signing";
import type { SuiteApp, SuiteRuntime } from "./types";

/** Integration bodies are small JSON documents; anything larger is refused unread. */
const MAX_BODY_BYTES = 1_000_000;

export type GuardResult =
  | {
      ok: true;
      caller: SuiteApp;
      /** The raw body, already read (a request body can be read only once). */
      body: string;
      /** The body parsed as JSON; undefined when it is empty or not JSON. */
      json: () => unknown;
      url: URL;
    }
  | { ok: false; response: Response };

/**
 * First line of every /api/suite/ route handler. Reads the raw body once,
 * checks the signature, the 5-minute window and the endpoint's allow-list, and
 * either hands back the caller and body or a ready 401. Logs nothing.
 *
 *   const guard = await guardSuiteRequest(request, { allow: ["site"] }, rt);
 *   if (!guard.ok) return guard.response;
 */
export async function guardSuiteRequest(request: Request, options: { allow: readonly SuiteApp[] }, rt: SuiteRuntime): Promise<GuardResult> {
  try {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_BODY_BYTES) return { ok: false, response: badRequest() };
    const method = request.method.toUpperCase();
    const body = method === "GET" || method === "HEAD" ? "" : await request.text();
    if (body.length > MAX_BODY_BYTES) return { ok: false, response: badRequest() };
    const url = new URL(request.url);
    const presented = { app: request.headers.get(HEADER_APP), timestamp: request.headers.get(HEADER_TIMESTAMP), signature: request.headers.get(HEADER_SIGNATURE) };
    let result = await verifySignature(rt, presented, { method, path: url.pathname + url.search, body }, options.allow);
    // Next hands a route handler the query string re-encoded: a caller's
    // "codes=A,B" arrives as "codes=A%2CB". The caller signed what it sent, so
    // a signature that fails is checked once more against the comma form.
    const commas = url.search.replace(/%2C/gi, ",");
    if (!result.ok && result.why === "bad_signature" && commas !== url.search) {
      result = await verifySignature(rt, presented, { method, path: url.pathname + commas, body }, options.allow);
    }
    if (!result.ok) return { ok: false, response: unauthorized() };
    return {
      ok: true,
      caller: result.caller,
      body,
      url,
      json: () => {
        try {
          return body ? (JSON.parse(body) as unknown) : undefined;
        } catch {
          return undefined;
        }
      },
    };
  } catch {
    // An unreadable body or URL: treat as unsigned.
    return { ok: false, response: unauthorized() };
  }
}
