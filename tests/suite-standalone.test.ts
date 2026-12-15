// SPEC-07 section 8, test 15: standing alone. With every SUITE_URL_* unset the
// app behaves as its own spec describes and nothing here makes an outbound
// request. (The other half of test 15, "the original test suite passes
// unchanged", is the rest of this folder: those files are not edited.)
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCESS_COOKIES, checkAccess } from "@/lib/access";
import type { Db } from "@/lib/db-core";
import { readSuiteConfig } from "@/lib/suite/config";
import { cronRoute, eventsRoute, healthRoute } from "@/lib/suite/routes";
import { createSessionValue } from "@/lib/suite/session";
import { signedHeaders } from "@/lib/suite/signing";
import { defineSuite } from "@/lib/suite/suite";
import { suiteDb } from "@/lib/suite-db";
import { kpiRoute, onLeaveRoute, staffRoute, summaryRoute } from "@/lib/suite-endpoints";
import { fixture } from "./helpers";

const ENV = {
  NODE_ENV: "test",
  SUITE_SECRET: "suite-request-secret-for-tests-01234567",
  SUITE_SESSION_SECRET: "suite-session-secret-for-tests-abcdefgh",
  CRON_SECRET: "cron-secret-for-tests-0123456789",
};

let db: Db;
let calls: string[];

beforeEach(async () => {
  db = (await fixture()).db;
  calls = [];
  // Any outbound request at all, through the kit or around it, is recorded here.
  vi.stubGlobal("fetch", async (input: unknown) => {
    calls.push(String(input));
    throw new Error("no network in this test");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("15. standing alone: every SUITE_URL_* unset", () => {
  it("makes no outbound request from anything a page, an action or an endpoint calls", async () => {
    const background: Promise<unknown>[] = [];
    const suite = defineSuite({ app: "hr", version: "0.1.0", db: () => suiteDb(db), env: ENV, schedule: (task) => void background.push(task()) });

    // The header banner and the /integration page with its two buttons.
    expect(await suite.failedEvents()).toBe(0);
    const status = await suite.status({ check: true });
    expect(status.neighbours).toEqual([]);
    expect(status.pending + status.failed).toBe(0);
    suite.drainLater();
    expect((await suite.retryNow()).requeued).toBe(0);
    for (const target of ["site", "shop", "book", "stock", "kpi"]) expect((await suite.sendTest(target)).ok).toBe(false);
    // Nothing can be queued for an app with no address, and nothing is read from one.
    for (const target of ["site", "shop", "book", "stock", "kpi"] as const) {
      expect(await suite.enqueue(suiteDb(db), { target, type: "suite.test", payload: {} })).toBeNull();
      expect((await suite.read(target, "/api/suite/health")).data).toBeNull();
      expect((await suite.fetch(target, "/api/suite/health")).ok).toBe(false);
      expect(await suite.enterUrl({ role: "owner", name: "Test Person", target })).toBeNull();
    }
    expect(await suite.drain()).toMatchObject({ sent: 0, failed: 0 });

    // Every endpoint still answers a signed caller, and answering triggers no request either.
    const rt = { config: readSuiteConfig("kpi", ENV) };
    const signed = async (p: string) => new Request(`https://hr.test${p}`, { headers: await signedHeaders(rt, { method: "GET", path: p, body: "" }) });
    expect((await healthRoute(suite)(await signed("/api/suite/health"))).status).toBe(200);
    expect((await staffRoute(suite)(await signed("/api/suite/staff"))).status).toBe(200);
    expect((await summaryRoute(suite)(await signed("/api/suite/summary"))).status).toBe(200);
    expect((await kpiRoute(suite)(await signed("/api/suite/kpi?week=2026-06-01"))).status).toBe(200);
    expect((await cronRoute(suite)(new Request("https://hr.test/api/suite/cron", { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } }))).status).toBe(200);
    const book = { config: readSuiteConfig("book", ENV) };
    const leavePath = "/api/suite/on-leave?date=2026-06-01";
    expect((await onLeaveRoute(suite)(new Request(`https://hr.test${leavePath}`, { headers: await signedHeaders(book, { method: "GET", path: leavePath, body: "" }) }))).status).toBe(200);
    const body = JSON.stringify({ event_id: crypto.randomUUID(), source: "kpi", type: "suite.test", created_at: new Date().toISOString(), payload: {} });
    const events = eventsRoute(suite, { allow: [], handlers: {} });
    expect((await events(new Request("https://hr.test/api/suite/events", { method: "POST", body, headers: await signedHeaders(rt, { method: "POST", path: "/api/suite/events", body }) }))).status).toBe(200);

    await Promise.all(background);
    expect(calls).toEqual([]);
    expect(await db.get("SELECT COUNT(*)::int AS n FROM suite_outbox")).toEqual({ n: 0 });
  });

  it("with SUITE_SECRET unset as well, every suite endpoint answers 401 and gives nothing", async () => {
    const suite = defineSuite({ app: "hr", version: "0.1.0", db: () => suiteDb(db), env: { NODE_ENV: "test" }, schedule: () => {} });
    const rt = { config: readSuiteConfig("kpi", ENV) };
    for (const [route, p] of [[healthRoute(suite), "/api/suite/health"], [staffRoute(suite), "/api/suite/staff"], [summaryRoute(suite), "/api/suite/summary"], [kpiRoute(suite), "/api/suite/kpi?week=2026-06-01"], [onLeaveRoute(suite), "/api/suite/on-leave?date=2026-06-01"], [cronRoute(suite), "/api/suite/cron"]] as const) {
      const response = await route(new Request(`https://hr.test${p}`, { headers: await signedHeaders(rt, { method: "GET", path: p, body: "" }) }));
      expect(response.status, p).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
    expect(calls).toEqual([]);
  });

  it("middleware and the session check behave as before: own login only, no launcher to go to", async () => {
    vi.stubEnv("ADMIN_PASSWORD", "the-admin-password");
    vi.stubEnv("SESSION_SECRET", "own-session-secret-for-tests-0123456789");
    for (const name of Object.keys(process.env)) if (name.startsWith("SUITE_")) vi.stubEnv(name, "");
    const { middleware } = await import("@/middleware");
    const { createSessionToken, SESSION_COOKIE } = await import("@/lib/session");
    const signedOut = await middleware(new NextRequest("https://hr.test/employees"));
    expect(signedOut.headers.get("location")).toBe("https://hr.test/login");
    const own = await createSessionToken("own-session-secret-for-tests-0123456789");
    const signedIn = await middleware(new NextRequest("https://hr.test/employees", { headers: { cookie: `${SESSION_COOKIE}=${own}` } }));
    expect(signedIn.headers.get("x-middleware-next")).toBe("1");
    // A suite cookie means nothing while the suite is not set up.
    const suiteCookie = await createSessionValue({ config: readSuiteConfig("hr", ENV) }, { role: "owner", name: "Test Person" });
    expect(await checkAccess({ own: undefined, suite: suiteCookie })).toEqual({ allowed: false, reason: "signed-out", launcher: null });
    expect(ACCESS_COOKIES).toEqual({ own: "hris_session", suite: "suite_session" });
    expect(calls).toEqual([]);
  });

  it("no page, component, action or library file of the app calls fetch itself", async () => {
    // The only code allowed to make a request is the kit (lib/suite), and it is switched off above.
    const root = path.resolve(__dirname, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (full !== path.join(root, "lib", "suite")) walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
      }
    };
    for (const dir of ["app", "components", "lib"]) walk(path.join(root, dir));
    files.push(path.join(root, "middleware.ts"));
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((file) => /\bfetch\s*\(|XMLHttpRequest|sendBeacon|new WebSocket|from "node:https?"/.test(fs.readFileSync(file, "utf8")));
    expect(offenders.map((f) => path.relative(root, f))).toEqual([]);
    // And the kit is never imported by a client component: its settings hold secrets.
    const clients = files.filter((file) => /^\s*["']use client["']/.test(fs.readFileSync(file, "utf8")));
    expect(clients.length).toBeGreaterThan(5);
    const leaking = clients.filter((file) => /from "@\/lib\/(suite|db|access|auth)/.test(fs.readFileSync(file, "utf8")));
    expect(leaking.map((f) => path.relative(root, f))).toEqual([]);
  });
});
