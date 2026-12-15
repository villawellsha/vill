import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_SIGNED_IN, VIEWER_REJECTED } from "@/lib/action";
import type { Db } from "@/lib/db-core";
import { ensureSuiteMetrics } from "@/lib/pull";
import { authConfig, createSessionToken, SESSION_COOKIE, type Role } from "@/lib/session";
import { suiteDb } from "@/lib/suite-db";
import { readSuiteConfig } from "@/lib/suite/config";
import { enqueueEvent } from "@/lib/suite/outbox";
import { createSessionValue, SUITE_SESSION_COOKIE, type SuiteRole } from "@/lib/suite/session";
import { put } from "./helpers";
import { testCookies } from "./setup";
import { entriesOf, json, suiteEnv, suiteFreshDb } from "./suite-helpers";

// SPEC-07 section 8, test 4, second half: every action rejects the roles that
// may not use it, whether the person came in by the app's own login or by the
// suite session. The real server actions run here; only the cookie jar, the
// database and the network are swapped.
const holder: { db: Db | null } = { db: null };
vi.mock("@/lib/db", () => ({ getDb: async () => holder.db }));

import * as entryActions from "@/app/(app)/entry/actions";
import * as entrySuiteActions from "@/app/(app)/entry/suite-actions";
import * as integrationActions from "@/app/(app)/integration/suite-actions";
import * as launcherActions from "@/app/suite/suite-actions";

const WEEK = "2026-12-07";
const IDLE = { ok: true, message: "" };
const ENV = suiteEnv();

const kpiAnswer = (url: URL) => {
  const values: Record<string, Record<string, number>> = {
    "book.test": { revenue: 64000, cash_collected: 58000, enquiries: 41 },
    "stock.test": { direct_costs: 18250 },
    "shop.test": { shop_orders: 12 },
    "hr.test": { late_count: 3 },
  };
  return json(200, { week: url.searchParams.get("week"), complete: true, values: values[url.hostname] });
};
const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  if (url.pathname === "/api/suite/kpi") return kpiAnswer(url);
  return json(200, { ok: true, duplicate: false });
});

type Result = { ok: boolean; message: string };

/** Every Owner-only suite action, called with input that succeeds for the Owner. */
const OWNER_ACTIONS: Record<string, () => Promise<Result>> = {
  "entry/fetchNowAction": () => entrySuiteActions.fetchNowAction(WEEK),
  "entry/takeAutomaticAction": () => entrySuiteActions.takeAutomaticAction(WEEK, "cash_collected"),
  "integration/retryNowAction": () => integrationActions.retryNowAction(),
  "integration/sendTestAction": () => integrationActions.sendTestAction("stock"),
};

type Who = { own?: Role; suite?: SuiteRole };

async function signIn(who: Who) {
  testCookies.clear();
  const config = authConfig();
  if (who.own && config.ready) testCookies.set(SESSION_COOKIE, await createSessionToken(who.own, config.secret));
  if (who.suite) testCookies.set(SUITE_SESSION_COOKIE, await createSessionValue({ config: readSuiteConfig("kpi") }, { role: who.suite, name: "Test Person" }));
}

const snapshot = async (db: Db) => ({
  entries: await db.all("select metric_id, week_start, value, source from entries order by metric_id, week_start"),
  auto: await db.all("select metric_id, week_start, value from auto_values order by metric_id, week_start"),
  pulls: await db.all("select week, app, status from suite_pulls order by week, app"),
  outbox: await db.all("select target, type, status from suite_outbox order by id"),
  notes: await db.all("select week_start, text from notes order by week_start"),
});

beforeEach(async () => {
  for (const [key, value] of Object.entries(ENV)) if (value !== undefined) vi.stubEnv(key, value);
  vi.stubGlobal("fetch", fetchStub);
  fetchStub.mockClear();
  const db = await suiteFreshDb();
  holder.db = db;
  await ensureSuiteMetrics(db, readSuiteConfig("kpi"));
  // A manual value with an automatic figure beside it, and one failed event to retry.
  await put(db, "cash_collected", WEEK, 50000);
  await db.run("insert into auto_values (metric_id, week_start, value, fetched_at) select id, $1, 58000, '2026-12-14T22:00:00.000Z' from metrics where key = 'cash_collected'", [WEEK]);
  await suiteDb(db).tx((t) => enqueueEvent(t, { target: "stock", type: "suite.test", payload: {} }, { config: readSuiteConfig("kpi") }));
  await db.run("update suite_outbox set status = 'failed', last_error = 'stock answered with status 422.'");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("suite actions: roles", () => {
  it("this test covers every exported action in the suite-actions files", () => {
    const root = path.resolve(import.meta.dirname, "..", "app");
    const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => /(^|[\\/])suite-actions\.ts$/.test(f));
    const exported = files.flatMap((file) => {
      const folder = path.basename(path.dirname(file));
      const source = fs.readFileSync(path.join(root, file), "utf8");
      expect(source.startsWith('"use server";'), file).toBe(true);
      return [...source.matchAll(/^export async function (\w+)/gm)].map((m) => `${folder}/${m[1]}`);
    });
    // The launcher's own two actions are the login and the logout; everything else is Owner only.
    expect(exported.sort()).toEqual([...Object.keys(OWNER_ACTIONS), "suite/suiteLoginAction", "suite/suiteLogoutAction"].sort());
    expect(Object.keys({ ...entrySuiteActions }).sort()).toEqual(["fetchNowAction", "takeAutomaticAction"]);
    expect(Object.keys({ ...integrationActions }).sort()).toEqual(["retryNowAction", "sendTestAction"]);
    expect(Object.keys({ ...launcherActions }).sort()).toEqual(["suiteLoginAction", "suiteLogoutAction"]);
  });

  const REJECTED: [string, Who, string][] = [
    ["no session", {}, NOT_SIGNED_IN],
    ["the app's own viewer session", { own: "viewer" }, VIEWER_REJECTED],
    ["a Manager suite session", { suite: "manager" }, VIEWER_REJECTED],
    ["a Staff suite session", { suite: "staff" }, NOT_SIGNED_IN],
  ];
  for (const name of Object.keys(OWNER_ACTIONS)) {
    for (const [label, who, message] of REJECTED) {
      it(`${name} rejects ${label}, changes nothing and asks nobody`, async () => {
        const before = await snapshot(holder.db!);
        await signIn(who);
        expect(await OWNER_ACTIONS[name]()).toEqual({ ok: false, message });
        expect(await snapshot(holder.db!)).toEqual(before);
        expect(fetchStub).not.toHaveBeenCalled();
      });
    }
  }

  it("a forged or wrongly signed suite cookie is no session at all", async () => {
    testCookies.clear();
    testCookies.set(SUITE_SESSION_COOKIE, "eyJrIjoicyIsInJvbGUiOiJvd25lciJ9.deadbeef");
    expect(await OWNER_ACTIONS["entry/fetchNowAction"]()).toEqual({ ok: false, message: NOT_SIGNED_IN });
    const other = readSuiteConfig("kpi", { ...ENV, SUITE_SESSION_SECRET: "some-other-session-secret-0123456789" });
    testCookies.set(SUITE_SESSION_COOKIE, await createSessionValue({ config: other }, { role: "owner", name: "X" }));
    expect(await OWNER_ACTIONS["entry/fetchNowAction"]()).toEqual({ ok: false, message: NOT_SIGNED_IN });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  for (const [label, who] of [["the app's own owner session", { own: "owner" }], ["an Owner suite session", { suite: "owner" }]] as [string, Who][]) {
    it(`the same calls succeed for ${label}`, async () => {
      await signIn(who);
      for (const name of Object.keys(OWNER_ACTIONS)) {
        const result = await OWNER_ACTIONS[name]();
        expect(result, `${name}: ${result.message}`).toMatchObject({ ok: true });
      }
      const entries = Object.fromEntries((await entriesOf(holder.db!, WEEK)).map((e) => [e.key, e]));
      expect(entries.revenue).toMatchObject({ value: 64000, source: "auto" });
      expect(entries.cash_collected).toMatchObject({ value: 58000, source: "auto" });
      expect(await holder.db!.all("select 1 from suite_outbox where status = 'failed'")).toEqual([]);
    });
  }

  it("the original actions accept an Owner suite session and reject a Manager's", async () => {
    const save = () => {
      const data = new FormData();
      data.set("week", WEEK);
      data.set("note", "");
      data.set("v:revenue", "123");
      return entryActions.saveWeekAction(IDLE, data);
    };
    await signIn({ suite: "manager" });
    expect(await save()).toEqual({ ok: false, message: VIEWER_REJECTED });
    await signIn({ suite: "staff" });
    expect(await save()).toEqual({ ok: false, message: NOT_SIGNED_IN });
    await signIn({ suite: "owner" });
    expect(await save()).toMatchObject({ ok: true });
    // The app's own session wins when both are present.
    await signIn({ own: "viewer", suite: "owner" });
    expect(await save()).toEqual({ ok: false, message: VIEWER_REJECTED });
  });

  it("'Fetch now' refuses the week in progress and a date that is not a Monday", async () => {
    await signIn({ own: "owner" });
    expect(await entrySuiteActions.fetchNowAction("2026-12-08")).toMatchObject({ ok: false });
    expect(await entrySuiteActions.fetchNowAction("2999-01-04")).toMatchObject({ ok: false });
    expect(await entrySuiteActions.takeAutomaticAction(WEEK, "opex_payroll")).toMatchObject({ ok: false });
    expect(fetchStub).not.toHaveBeenCalled();
  });
});

describe("launcher sign-in and sign-out", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    return data;
  };

  it("a right password sets the suite cookie with the role and the name; logging out clears it", async () => {
    testCookies.clear();
    await expect(launcherActions.suiteLoginAction(IDLE, form({ name: "Maria S.", password: "manager-pass" }))).rejects.toThrow("redirect:/suite");
    const { verifySessionValue } = await import("@/lib/suite/session");
    expect(await verifySessionValue({ config: readSuiteConfig("kpi") }, testCookies.get(SUITE_SESSION_COOKIE))).toMatchObject({ role: "manager", name: "Maria S." });
    expect(testCookies.has(SESSION_COOKIE)).toBe(false);

    await expect(launcherActions.suiteLogoutAction()).rejects.toThrow("redirect:/suite");
    expect(testCookies.get(SUITE_SESSION_COOKIE) ?? "").toBe("");
  });

  it("'Other' with a typed name is accepted; a wrong password sets nothing", async () => {
    testCookies.clear();
    expect(await launcherActions.suiteLoginAction(IDLE, form({ name: "__other__", other: "Visiting Auditor", password: "nope" }))).toEqual({ ok: false, message: "Wrong password." });
    expect(testCookies.size).toBe(0);
    await expect(launcherActions.suiteLoginAction(IDLE, form({ name: "__other__", other: "Visiting Auditor", password: "staff-pass" }))).rejects.toThrow("redirect:/suite");
    const { verifySessionValue } = await import("@/lib/suite/session");
    expect(await verifySessionValue({ config: readSuiteConfig("kpi") }, testCookies.get(SUITE_SESSION_COOKIE))).toMatchObject({ role: "staff", name: "Visiting Auditor" });
  });

  it("says so when suite login is switched off", async () => {
    testCookies.clear();
    vi.stubEnv("SUITE_STAFF_PASSWORD", "owner-pass");
    const result = await launcherActions.suiteLoginAction(IDLE, form({ name: "A", password: "owner-pass" }));
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/^Suite login is switched off/);
    expect(testCookies.has(SUITE_SESSION_COOKIE)).toBe(false);
  });
});
