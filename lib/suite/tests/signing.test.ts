import { afterEach, describe, expect, it, vi } from "vitest";
import { readSuiteConfig } from "../config";
import { suiteFetch } from "../fetch";
import { guardSuiteRequest } from "../guard";
import { signedHeaders } from "../signing";
import type { SuiteApp, SuiteRuntime } from "../types";
import { jsonResponse, makeClock, MIN, runtime, SECRET, stubNetwork, testEnv, type Env } from "./helpers";

// SPEC-07 section 8, test 1.

const clock = makeClock();
const BODY = JSON.stringify({ hello: "MARKER-BODY-7731" });

interface Shape {
  method?: string;
  path?: string;
  body?: string;
  url?: string;
  headers?: Record<string, string>;
}

/** A request signed by `caller` for POST /api/suite/events, then altered by `change` after signing. */
async function signed(caller: SuiteApp, sign: Shape = {}, change: Shape = {}, env: Env = {}): Promise<Request> {
  const method = sign.method ?? "POST";
  const path = sign.path ?? "/api/suite/events?x=1";
  const body = sign.body ?? (method === "GET" ? "" : BODY);
  const headers = await signedHeaders(runtime(caller, clock, undefined, env), { method, path, body });
  const finalMethod = change.method ?? method;
  const finalBody = change.body ?? body;
  return new Request(change.url ?? `https://stock.test${change.path ?? path}`, {
    method: finalMethod,
    headers: { ...headers, ...change.headers },
    body: finalMethod === "GET" ? undefined : finalBody,
  });
}

const receiver = (env: Env = {}): SuiteRuntime => runtime("stock", clock, undefined, env);
const guard = (request: Request, allow: SuiteApp[] = ["book", "shop"], rt = receiver()) => guardSuiteRequest(request, { allow }, rt);

async function expectRejected(request: Request, allow?: SuiteApp[], rt?: SuiteRuntime) {
  const result = await guard(request, allow, rt);
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.response.status).toBe(401);
  expect(await result.response.json()).toEqual({ error: "unauthorized" });
  expect(result.response.headers.get("cache-control")).toBe("no-store");
}

afterEach(() => vi.restoreAllMocks());

describe("signed requests", () => {
  it("accepts a correctly signed request and hands back the caller and the raw body", async () => {
    const result = await guard(await signed("book"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.caller).toBe("book");
    expect(result.body).toBe(BODY);
    expect(result.json()).toEqual({ hello: "MARKER-BODY-7731" });
  });

  it("accepts a signed GET with a query string", async () => {
    const result = await guard(await signed("book", { method: "GET", path: "/api/suite/bookings/costs?codes=VW-1,VW-2" }));
    expect(result.ok).toBe(true);
  });

  it("accepts a signed GET whose commas the web server re-wrote as %2C on the way in", async () => {
    // Next hands a route handler the query re-encoded, so "codes=A,B" arrives as "codes=A%2CB".
    const sign = { method: "GET", path: "/api/suite/bookings/costs?codes=VW-1,VW-2" };
    const result = await guard(await signed("book", sign, { path: "/api/suite/bookings/costs?codes=VW-1%2CVW-2" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.url.searchParams.get("codes")).toBe("VW-1,VW-2");
    // Only the comma is forgiven: a different list is still refused.
    await expectRejected(await signed("book", sign, { path: "/api/suite/bookings/costs?codes=VW-1%2CVW-3" }));
    await expectRejected(await signed("book", sign, { path: "/api/suite/bookings/costs?codes=VW-1%2FVW-2" }));
  });

  it("sends the three headers in the documented format", async () => {
    const headers = await signedHeaders(runtime("book", clock), { method: "POST", path: "/api/suite/events", body: BODY });
    expect(headers["X-Suite-App"]).toBe("book");
    expect(headers["X-Suite-Timestamp"]).toBe(String(Math.floor(clock.now().getTime() / 1000)));
    expect(headers["X-Suite-Signature"]).toMatch(/^[0-9a-f]{64}$/);
    // Independent check of the formula in section 4.1.
    const { createHmac } = await import("node:crypto");
    const expected = createHmac("sha256", SECRET).update(`${headers["X-Suite-Timestamp"]}\nPOST\n/api/suite/events\n${BODY}`).digest("hex");
    expect(headers["X-Suite-Signature"]).toBe(expected);
  });

  it("rejects a changed body", async () => {
    await expectRejected(await signed("book", {}, { body: BODY.replace("7731", "7732") }));
  });

  it("rejects a changed path or query", async () => {
    await expectRejected(await signed("book", {}, { path: "/api/suite/events?x=2" }));
    await expectRejected(await signed("book", {}, { path: "/api/suite/other?x=1" }));
  });

  it("rejects a changed method", async () => {
    await expectRejected(await signed("book", { method: "POST", body: "" }, { method: "PUT" }));
  });

  it("rejects a changed timestamp", async () => {
    const later = String(Math.floor(clock.now().getTime() / 1000) + 1);
    await expectRejected(await signed("book", {}, { headers: { "X-Suite-Timestamp": later } }));
  });

  it("the caller name is checked against the allow-list but is not part of the signature (section 4.1 formula)", async () => {
    // The formula in section 4.1 signs timestamp, method, path and body only. Every app holds the
    // same secret, so the name is a statement by a trusted party, not a proof. This test pins that down.
    await expectRejected(await signed("book", {}, { headers: { "X-Suite-App": "kpi" } }));
    expect((await guard(await signed("book", {}, { headers: { "X-Suite-App": "shop" } }))).ok).toBe(true);
  });

  it("rejects a timestamp 6 minutes old, and one 6 minutes ahead, but accepts 4 minutes", async () => {
    const request = await signed("book");
    const at = (ms: number): SuiteRuntime => ({ ...receiver(), now: () => new Date(clock.now().getTime() + ms) });
    await expectRejected(request.clone(), undefined, at(6 * MIN));
    await expectRejected(request.clone(), undefined, at(-6 * MIN));
    expect((await guard(request.clone(), undefined, at(4 * MIN))).ok).toBe(true);
    expect((await guard(request.clone(), undefined, at(-4 * MIN))).ok).toBe(true);
  });

  it("rejects a caller that is not on the endpoint's allow-list", async () => {
    await expectRejected(await signed("kpi"));
    await expectRejected(await signed("book"), []);
    expect((await guard(await signed("kpi"), ["kpi"])).ok).toBe(true);
  });

  it("rejects an unknown app name even when the signature is right", async () => {
    const request = await signed("book", {}, { headers: { "X-Suite-App": "admin" } });
    await expectRejected(request, ["admin" as SuiteApp, "book"]);
  });

  it("rejects missing or malformed headers without throwing", async () => {
    await expectRejected(new Request("https://stock.test/api/suite/events", { method: "POST", body: BODY }));
    await expectRejected(await signed("book", {}, { headers: { "X-Suite-Signature": "zz" } }));
    await expectRejected(await signed("book", {}, { headers: { "X-Suite-Signature": "" } }));
    await expectRejected(await signed("book", {}, { headers: { "X-Suite-Timestamp": "yesterday" } }));
  });

  it("rejects a request signed with a different secret", async () => {
    await expectRejected(await signed("book", {}, {}, { SUITE_SECRET: "another-secret-another-secret-another-1" }));
  });

  it("rejects everything while SUITE_SECRET is unset", async () => {
    const request = await signed("book");
    await expectRejected(request.clone(), undefined, receiver({ SUITE_SECRET: undefined }));
    await expectRejected(request.clone(), undefined, receiver({ SUITE_SECRET: "" }));
    // Even a request "signed" with the empty key.
    const { createHmac } = await import("node:crypto");
    const ts = String(Math.floor(clock.now().getTime() / 1000));
    const forged = createHmac("sha256", "").update(`${ts}\nGET\n/api/suite/health\n`).digest("hex");
    const empty = new Request("https://stock.test/api/suite/health", { headers: { "X-Suite-App": "book", "X-Suite-Timestamp": ts, "X-Suite-Signature": forged } });
    await expectRejected(empty, undefined, receiver({ SUITE_SECRET: undefined }));
  });

  it("in production, treats a secret shorter than 32 characters as unset", async () => {
    const env = { NODE_ENV: "production", SUITE_SECRET: "short-secret" };
    expect(readSuiteConfig("stock", testEnv(env)).secret).toBeNull();
    await expectRejected(await signed("book", {}, {}, { SUITE_SECRET: "short-secret" }), undefined, receiver(env));
  });
});

describe("suiteFetch (signed outbound requests)", () => {
  it("makes a request the receiving app's guard accepts", async () => {
    const net = stubNetwork();
    net.respond(async (call) => {
      const result = await guard(new Request(call.url, { method: call.method, headers: call.headers }), ["book"]);
      return result.ok ? jsonResponse(200, { seen: result.caller }) : result.response;
    });
    const result = await suiteFetch(runtime("book", clock, net), "stock", "/api/suite/bookings/costs?codes=A,B");
    expect(result).toEqual({ ok: true, status: 200, json: { seen: "book" } });
    expect(net.calls[0].url).toBe("https://stock.test/api/suite/bookings/costs?codes=A,B");
  });

  it("sends the Vercel bypass header only when one is set for that target", async () => {
    const net = stubNetwork();
    const rt = runtime("book", clock, net, { SUITE_BYPASS_STOCK: "bypass-value-1" });
    await suiteFetch(rt, "stock", "/api/suite/health");
    await suiteFetch(rt, "hr", "/api/suite/health");
    expect(net.calls[0].headers["x-vercel-protection-bypass"]).toBe("bypass-value-1");
    expect(net.calls[1].headers["x-vercel-protection-bypass"]).toBeUndefined();
  });

  it("sends nothing while SUITE_SECRET is unset, or when the target has no address", async () => {
    const net = stubNetwork();
    expect(await suiteFetch(runtime("book", clock, net, { SUITE_SECRET: undefined }), "stock", "/api/suite/health")).toMatchObject({ ok: false, reason: "disabled" });
    expect(await suiteFetch(runtime("book", clock, net, { SUITE_URL_STOCK: undefined }), "stock", "/api/suite/health")).toMatchObject({ ok: false, reason: "off" });
    expect(net.calls).toHaveLength(0);
  });

  it("gives up after the timeout instead of hanging or throwing", async () => {
    const net = stubNetwork();
    net.respond(() => new Promise<Response>(() => {}));
    const started = Date.now();
    const result = await suiteFetch(runtime("book", clock, net), "stock", "/api/suite/health", { timeoutMs: 50 });
    expect(result).toMatchObject({ ok: false, reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("reports a dead neighbour, an error status and a non-JSON answer as failures, never as exceptions", async () => {
    const net = stubNetwork();
    const rt = runtime("book", clock, net);
    net.respond(() => {
      throw new TypeError("fetch failed");
    });
    expect(await suiteFetch(rt, "stock", "/api/suite/health")).toMatchObject({ ok: false, reason: "network", status: null });
    net.respond(() => jsonResponse(503, { error: "down" }));
    expect(await suiteFetch(rt, "stock", "/api/suite/health")).toMatchObject({ ok: false, reason: "http", status: 503 });
    net.respond(() => new Response("<html>Log in</html>", { status: 200 }));
    expect(await suiteFetch(rt, "stock", "/api/suite/health")).toMatchObject({ ok: false, reason: "bad_json", status: 200 });
  });
});

describe("logs", () => {
  it("never writes the secret, a signature or a body to the console", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    }
    const good = await signed("book");
    const signature = good.headers.get("X-Suite-Signature")!;
    await guard(good.clone());
    await guard(await signed("book", {}, { body: "tampered MARKER-BODY-7731" }));
    await guard(await signed("kpi"));
    const net = stubNetwork();
    net.respond(() => {
      throw new Error("boom MARKER-BODY-7731");
    });
    await suiteFetch(runtime("book", clock, net), "stock", "/api/suite/events", { method: "POST", body: BODY });
    const text = lines.join("\n");
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(signature);
    expect(text).not.toContain("MARKER-BODY-7731");
  });
});
