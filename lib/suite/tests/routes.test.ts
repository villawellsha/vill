import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cronRoute, enterRoute, eventsRoute, healthRoute, suiteRoute } from "../routes";
import { createEnterToken, SUITE_SESSION_COOKIE } from "../session";
import { signedHeaders } from "../signing";
import { defineSuite, type Suite } from "../suite";
import { SuiteReject, type SuiteApp } from "../types";
import { freshDb, jsonResponse, makeClock, MIN, outbox, runtime, stubNetwork, testEnv, things, type Clock, type Env, type Network, type TestDb } from "./helpers";

// The ready-made route handlers and the status-page data, end to end: two
// "apps" (book and stock) on separate databases, wired to each other through
// the stubbed network, so an event really travels outbox → signed POST → inbox.

let bookDb: TestDb;
let stockDb: TestDb;
let clock: Clock;
let net: Network;
let background: Promise<unknown>[];
let env: Env;

function app(name: SuiteApp, db: TestDb): Suite {
  return defineSuite({ app: name, version: "1.2.3", db: () => db, env, fetch: net.fetch, now: clock.now, schedule: (task) => void background.push(task()) });
}
const settle = async () => {
  while (background.length) await background.shift();
};

async function signedRequest(caller: SuiteApp, method: string, path: string, body = "", host = "https://stock.test"): Promise<Request> {
  const headers = await signedHeaders(runtime(caller, clock), { method, path, body });
  return new Request(host + path, { method, headers, body: method === "GET" ? undefined : body });
}

beforeAll(async () => {
  bookDb = await freshDb();
  stockDb = await freshDb();
});
afterAll(async () => {
  await bookDb.close();
  await stockDb.close();
});
beforeEach(async () => {
  await bookDb.reset();
  await stockDb.reset();
  clock = makeClock();
  net = stubNetwork();
  background = [];
  env = testEnv({ CRON_SECRET: "cron-secret-value-1234567890" });
});

/** Routes requests for stock.test to the stock app's handlers; everything else is down. */
function wire(stock: Suite, stockUp = () => true) {
  const events = eventsRoute(stock, {
    allow: ["book", "shop"],
    handlers: {
      "booking.confirmed": async (tx, e) => void (await tx.run("insert into app_things (label) values ($1)", [(e.payload as { code: string }).code])),
      "order.placed": async () => {
        throw new SuiteReject("Unknown SKU SOAP-99");
      },
    },
  });
  const health = healthRoute(stock);
  net.respond(async (call) => {
    const url = new URL(call.url);
    if (url.origin !== "https://stock.test" || !stockUp()) return jsonResponse(503, {});
    const request = new Request(call.url, { method: call.method, headers: call.headers, body: call.method === "GET" ? undefined : call.body });
    return url.pathname === "/api/suite/events" ? events(request) : health(request);
  });
}

describe("health", () => {
  it("answers a signed request with name, version and Manila time, and nothing without a signature", async () => {
    const health = healthRoute(app("stock", stockDb));
    const response = await health(await signedRequest("kpi", "GET", "/api/suite/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ app: "stock", version: "1.2.3", time: "2026-12-15T10:00:00+08:00" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    const unsigned = await health(new Request("https://stock.test/api/suite/health"));
    expect(unsigned.status).toBe(401);
    expect(await unsigned.json()).toEqual({ error: "unauthorized" });
  });
});

describe("events, end to end", () => {
  it("an event queued in book arrives in stock once, even when delivered again", async () => {
    const book = app("book", bookDb);
    const stock = app("stock", stockDb);
    wire(stock);
    await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "booking.confirmed", payload: { code: "VW-2612-0004" } }));
    book.drainLater();
    await settle();
    expect((await outbox(bookDb))[0].status).toBe("sent");
    expect(await things(stockDb)).toEqual(["VW-2612-0004"]);

    // The same envelope again (as after a lost answer).
    const body = net.calls[0].body;
    const again = await eventsRoute(stock, { allow: ["book"], handlers: {} })(await signedRequest("book", "POST", "/api/suite/events", body));
    expect(await again.json()).toEqual({ ok: true, duplicate: true });
    expect(await things(stockDb)).toEqual(["VW-2612-0004"]);
  });

  it("a rejected event comes back as 422 and is marked failed in the sender, with the reason", async () => {
    const book = app("book", bookDb);
    wire(app("stock", stockDb));
    await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "order.placed", payload: { sku: "SOAP-99" } }));
    await book.drain();
    expect((await outbox(bookDb))[0]).toMatchObject({ status: "failed", last_error: "Unknown SKU SOAP-99" });
    expect(await book.failedEvents()).toBe(1);
  });

  it("refuses an event from an app that is not on the endpoint's list, or whose source is not the signer", async () => {
    const route = eventsRoute(app("stock", stockDb), { allow: ["book"], handlers: { "x.y": async () => {} } });
    const fromShop = JSON.stringify({ event_id: "e-1", source: "shop", type: "x.y", created_at: "", payload: {} });
    expect((await route(await signedRequest("shop", "POST", "/api/suite/events", fromShop))).status).toBe(401);
    const lying = JSON.stringify({ event_id: "e-2", source: "book", type: "x.y", created_at: "", payload: {} });
    expect((await route(await signedRequest("shop", "POST", "/api/suite/events", lying))).status).toBe(401);
    expect((await route(await signedRequest("book", "POST", "/api/suite/events", "not json"))).status).toBe(400);
    expect(await stockDb.all("select event_id from suite_inbox")).toEqual([]);
  });

  it("catches up in order when the neighbour comes back", async () => {
    const book = app("book", bookDb);
    let up = false;
    wire(app("stock", stockDb), () => up);
    for (const code of ["A", "B", "C"]) await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "booking.confirmed", payload: { code } }));
    await book.drain();
    expect(await things(stockDb)).toEqual([]);
    up = true;
    clock.advance(MIN);
    await book.drain();
    expect(await things(stockDb)).toEqual(["A", "B", "C"]);
  });
});

describe("cron", () => {
  it("accepts the bearer secret or a suite signature, and nothing else", async () => {
    const cron = cronRoute(app("book", bookDb));
    const url = "https://book.test/api/suite/cron";
    expect((await cron(new Request(url))).status).toBe(401);
    expect((await cron(new Request(url, { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    expect((await cron(new Request(url, { headers: { authorization: "Bearer " } }))).status).toBe(401);
    expect((await cron(new Request(url, { headers: { authorization: "Bearer cron-secret-value-1234567890" } }))).status).toBe(200);
    expect((await cron(await signedRequest("kpi", "GET", "/api/suite/cron", "", "https://book.test"))).status).toBe(200);
  });

  it("with CRON_SECRET unset, an empty bearer does not get in", async () => {
    env = testEnv({ CRON_SECRET: undefined });
    const cron = cronRoute(app("book", bookDb));
    expect((await cron(new Request("https://book.test/api/suite/cron", { headers: { authorization: "Bearer " } }))).status).toBe(401);
    expect((await cron(new Request("https://book.test/api/suite/cron", { headers: { authorization: "Bearer undefined" } }))).status).toBe(401);
  });

  it("delivers what is due and runs a named job", async () => {
    const book = app("book", bookDb);
    wire(app("stock", stockDb));
    await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "booking.confirmed", payload: { code: "VW-9" } }));
    let pulled = 0;
    const cron = cronRoute(book, { jobs: { pull: async () => void pulled++ } });
    const auth = { headers: { authorization: "Bearer cron-secret-value-1234567890" } };
    expect(await (await cron(new Request("https://book.test/api/suite/cron?job=pull", auth))).json()).toEqual({ ok: true, sent: 1, deferred: 0, failed: 0, job: "done" });
    expect(pulled).toBe(1);
    expect(await (await cron(new Request("https://book.test/api/suite/cron?job=nope", auth))).json()).toMatchObject({ job: "unknown" });
    expect(await things(stockDb)).toEqual(["VW-9"]);
  });
});

describe("enter", () => {
  const token = (target: SuiteApp = "stock") => createEnterToken(runtime("kpi", clock), { role: "manager", name: "Maria S.", target });

  it("sets this app's own session cookie and goes home; the token then no longer works", async () => {
    const stock = app("stock", stockDb);
    const enter = enterRoute(stock, { home: "/today" });
    const url = `https://stock.test/api/suite/enter?t=${encodeURIComponent(await token())}`;
    const response = await enter(new Request(url));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://stock.test/today");
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toMatch(new RegExp(`^${SUITE_SESSION_COOKIE}=[^;]+; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200$`));
    const value = cookie.split(";")[0].split("=")[1];
    expect(await stock.verifySession(value)).toMatchObject({ role: "manager", name: "Maria S." });
    expect(await stock.sessionFromRequest(new Request("https://stock.test/", { headers: { cookie: cookie.split(";")[0] } }))).toMatchObject({ role: "manager" });

    const second = await enter(new Request(url));
    expect(second.headers.get("location")).toBe("https://kpi.test/suite?notice=link-expired");
    expect(second.headers.get("set-cookie")).toBeNull();
  });

  it("marks the cookie Secure in production", async () => {
    env = testEnv({ NODE_ENV: "production" });
    const response = await enterRoute(app("stock", stockDb))(new Request(`https://stock.test/api/suite/enter?t=${encodeURIComponent(await token())}`));
    expect(response.headers.get("set-cookie")).toMatch(/; Secure$/);
  });

  it("sends a bad or missing token back to the launcher, or to the app's own login when there is no launcher", async () => {
    const enter = enterRoute(app("stock", stockDb));
    expect((await enter(new Request("https://stock.test/api/suite/enter"))).headers.get("location")).toBe("https://kpi.test/suite?notice=link-expired");
    expect((await enter(new Request("https://stock.test/api/suite/enter?t=rubbish"))).headers.get("location")).toBe("https://kpi.test/suite?notice=link-expired");
    env = testEnv({ SUITE_URL_KPI: undefined });
    const alone = await enterRoute(app("stock", stockDb), { loginPath: "/signin" })(new Request("https://stock.test/api/suite/enter?t=rubbish"));
    expect(alone.headers.get("location")).toBe("https://stock.test/signin");
  });

  it("sends a role with no access back to the launcher without a cookie", async () => {
    const enter = enterRoute(app("stock", stockDb), { allowRole: (role) => role === "owner" });
    const response = await enter(new Request(`https://stock.test/api/suite/enter?t=${encodeURIComponent(await token())}`));
    expect(response.headers.get("location")).toBe("https://kpi.test/suite?notice=no-access");
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("never redirects off the app, whatever `home` says", async () => {
    const enter = enterRoute(app("stock", stockDb), { home: "//evil.test/x" });
    const response = await enter(new Request(`https://stock.test/api/suite/enter?t=${encodeURIComponent(await token())}`));
    expect(response.headers.get("location")).toBe("https://stock.test/");
  });
});

describe("suiteRoute", () => {
  it("wraps an app's own endpoint: signature, allow-list, JSON, no-store, and a plain 500 on a crash", async () => {
    const stock = app("stock", stockDb);
    const summary = suiteRoute(stock, { allow: ["kpi"] }, async ({ url, caller }) => ({ line: `${caller} asked ${url.searchParams.get("q")}` }));
    const ok = await summary(await signedRequest("kpi", "GET", "/api/suite/summary?q=1"));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ line: "kpi asked 1" });
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect((await summary(await signedRequest("book", "GET", "/api/suite/summary?q=1"))).status).toBe(401);
    const crash = suiteRoute(stock, { allow: ["kpi"] }, async () => {
      throw new Error("secret detail");
    });
    const failed = await crash(await signedRequest("kpi", "GET", "/api/suite/summary"));
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("secret detail");
  });

  it("a signed request received also starts a delivery run", async () => {
    const book = app("book", bookDb);
    wire(app("stock", stockDb));
    await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "booking.confirmed", payload: { code: "VW-7" } }));
    await healthRoute(book)(await signedRequest("kpi", "GET", "/api/suite/health", "", "https://book.test"));
    await settle();
    expect((await outbox(bookDb))[0].status).toBe("sent");
  });
});

describe("status page data", () => {
  it("lists neighbours with their last check, counts, and recent events", async () => {
    const book = app("book", bookDb);
    wire(app("stock", stockDb));
    await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "booking.confirmed", payload: { code: "VW-1" } }));
    await bookDb.tx((t) => book.enqueue(t, { target: "hr", type: "x.y", payload: {} }));
    await book.drain();

    const before = await book.status();
    expect(before.neighbours.map((n) => [n.app, n.url, n.lastCheck])).toEqual([
      ["site", "https://site.test", null],
      ["hr", "https://hr.test", null],
      ["shop", "https://shop.test", null],
      ["stock", "https://stock.test", null],
      ["kpi", "https://kpi.test", null],
    ]);

    const status = await book.status({ check: true });
    expect(status).toMatchObject({ app: "book", enabled: true, problems: [], pending: 1, failed: 0 });
    const byApp = Object.fromEntries(status.neighbours.map((n) => [n.app, n.lastCheck]));
    expect(byApp.stock).toEqual({ ok: true, at: clock.now().toISOString(), detail: "Answered (version 1.2.3).", skewSeconds: 0, clockWarning: false });
    expect(byApp.hr).toMatchObject({ ok: false, detail: "hr answered with status 503.", skewSeconds: null });
    expect(status.sent.map((e) => [e.target, e.type, e.status])).toEqual([["hr", "x.y", "pending"], ["stock", "booking.confirmed", "sent"]]);
    expect(status.sent[0].last_error).toBe("hr answered with status 503.");

    const received = (await app("stock", stockDb).status()).received;
    expect(received.map((e) => [e.source, e.type, e.result])).toEqual([["book", "booking.confirmed", "ok"]]);
  });

  it("flags a neighbour whose clock is more than 2 minutes off", async () => {
    net.respond(() => jsonResponse(200, { app: "stock", version: "0.1.0", time: "2026-12-15T10:03:00+08:00" }));
    env = testEnv({ SUITE_URL_SITE: undefined, SUITE_URL_HR: undefined, SUITE_URL_SHOP: undefined, SUITE_URL_KPI: undefined });
    const book = app("book", bookDb);
    const status = await book.status({ check: true });
    expect(status.neighbours).toHaveLength(1);
    expect(status.neighbours[0].lastCheck).toMatchObject({ ok: true, skewSeconds: 180, clockWarning: true });
  });

  it("says so, in plain words and without the values, when the secrets are unusable", async () => {
    env = testEnv({ SUITE_SECRET: undefined, SUITE_SESSION_SECRET: undefined, CRON_SECRET: undefined });
    const status = await app("book", bookDb).status({ check: true });
    expect(status.enabled).toBe(false);
    expect(status.problems).toHaveLength(3);
    expect(status.problems[0]).toContain("SUITE_SECRET is not set");
    expect(net.calls).toHaveLength(0);
  });

  it("with every SUITE_URL_* unset there are no neighbours and no outbound request", async () => {
    env = { NODE_ENV: "test" };
    const book = app("book", bookDb);
    expect(await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "booking.confirmed", payload: {} }))).toBeNull();
    await book.drain();
    const status = await book.status({ check: true });
    expect(status.neighbours).toEqual([]);
    expect(await book.read("hr", "/api/suite/staff")).toEqual({ data: null, asOf: null, stale: false });
    expect(await book.enterUrl({ role: "owner", name: "A", target: "stock" })).toBeNull();
    expect(net.calls).toHaveLength(0);
  });

  it("Retry now re-queues failed events and delivers them", async () => {
    const book = app("book", bookDb);
    let reject = true;
    net.respond(() => (reject ? jsonResponse(422, { error: "rejected", reason: "Not yet" }) : jsonResponse(200, { ok: true, duplicate: false })));
    await bookDb.tx((t) => book.enqueue(t, { target: "stock", type: "booking.confirmed", payload: {} }));
    await book.drain();
    expect(await book.failedEvents()).toBe(1);
    reject = false;
    expect(await book.retryNow()).toMatchObject({ requeued: 1, drain: { sent: 1 } });
    expect(await book.failedEvents()).toBe(0);
  });

  it("Send test reaches a neighbour's inbox, and reports a dead one in plain words without throwing", async () => {
    const book = app("book", bookDb);
    wire(app("stock", stockDb));
    expect(await book.sendTest("stock")).toEqual({ ok: true, message: "stock received the test." });
    expect(await stockDb.all("select source, type, result from suite_inbox")).toEqual([{ source: "book", type: "suite.test", result: "ok" }]);
    expect(await book.sendTest("hr")).toEqual({ ok: false, message: "hr answered with status 503." });
    expect(await book.sendTest("hr")).toMatchObject({ ok: false, message: expect.stringContaining("waiting behind earlier events") });
    expect(await book.sendTest("book")).toMatchObject({ ok: false });
    expect(await book.sendTest("nowhere")).toMatchObject({ ok: false });
  });
});
