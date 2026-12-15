import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db-core";
import { launcherStaff, tileSummary } from "@/lib/launcher";
import { json, makeClock, stubNetwork, suiteEnv, suiteFreshDb, testSuite, type Clock, type Network } from "./suite-helpers";

// The launcher's two reads: the name picker (hr's staff list, cached 1 hour)
// and each tile's one-line summary. A neighbour being down is never an error.

const STAFF = {
  staff: [
    { employee_no: "E-0007", display_name: "Maria S.", department: "Events", position: "Coordinator" },
    { employee_no: "E-0002", display_name: "Ana C.", department: "Housekeeping", position: "Lead" },
  ],
};

let db: Db;
let net: Network;
let clock: Clock;
const env = suiteEnv();

beforeEach(async () => {
  db = await suiteFreshDb();
  net = stubNetwork();
  clock = makeClock();
});

describe("name picker", () => {
  it("lists hr's display names in alphabetical order and asks again only after an hour", async () => {
    net.answer("hr", () => STAFF);
    const suite = testSuite(db, env, net, clock);
    expect(await launcherStaff(suite)).toEqual({ names: ["Ana C.", "Maria S."], state: "ok", asOf: "2026-12-15T02:00:00.000Z" });
    expect(net.calls.map((c) => `${c.app} ${c.path}`)).toEqual(["hr /api/suite/staff"]);

    clock.advance(59 * 60_000);
    await launcherStaff(suite);
    expect(net.calls).toHaveLength(1);

    // A resigned employee disappears at the next refresh.
    net.answer("hr", () => ({ staff: [STAFF.staff[0]] }));
    clock.advance(2 * 60_000);
    expect((await launcherStaff(suite)).names).toEqual(["Maria S."]);
    expect(net.calls).toHaveLength(2);
  });

  it("falls back to the remembered list when hr is down, and to free text when there is none", async () => {
    const suite = testSuite(db, env, net, clock);
    expect(await launcherStaff(suite)).toEqual({ names: [], state: "down", asOf: null });
    net.answer("hr", () => STAFF);
    await launcherStaff(suite);
    net.answer("hr", () => "down");
    clock.advance(2 * 3600_000);
    expect(await launcherStaff(suite)).toEqual({ names: ["Ana C.", "Maria S."], state: "stale", asOf: "2026-12-15T02:00:00.000Z" });
  });

  it("refuses an answer of the wrong shape and keeps only names", async () => {
    const suite = testSuite(db, env, net, clock);
    net.answer("hr", () => ({ staff: "nope" }));
    expect((await launcherStaff(suite)).state).toBe("down");
    net.answer("hr", () => ({ staff: [{ display_name: "  Bea T. " }, { display_name: 7 }, { display_name: "" }, { display_name: "Bea T." }, null] }));
    expect(await launcherStaff(suite)).toMatchObject({ names: ["Bea T."], state: "ok" });
  });

  it("is off when hr has no address", async () => {
    const suite = testSuite(db, suiteEnv({ SUITE_URL_HR: undefined }), net, clock);
    expect(await launcherStaff(suite)).toEqual({ names: [], state: "off", asOf: null });
    expect(net.calls).toHaveLength(0);
  });
});

describe("tile summary", () => {
  it("shows the neighbour's one line, remembered for a minute", async () => {
    net.answer("book", () => ({ line: "3 payments to verify" }));
    const suite = testSuite(db, env, net, clock);
    expect(await tileSummary(suite, "book")).toEqual({ state: "ok", line: "3 payments to verify", asOf: "2026-12-15T02:00:00.000Z" });
    expect(net.calls[0].path).toBe("/api/suite/summary");
    clock.advance(30_000);
    await tileSummary(suite, "book");
    expect(net.calls).toHaveLength(1);
    clock.advance(31_000);
    await tileSummary(suite, "book");
    expect(net.calls).toHaveLength(2);
  });

  it("an empty line is a calm nothing, not a failure", async () => {
    net.answer("stock", () => ({ line: "" }));
    expect(await tileSummary(testSuite(db, env, net, clock), "stock")).toMatchObject({ state: "ok", line: "" });
  });

  it("when the neighbour does not answer: the last line with its time, or nothing, never an error", async () => {
    const suite = testSuite(db, env, net, clock);
    expect(await tileSummary(suite, "shop")).toEqual({ state: "down", line: null, asOf: null });
    net.answer("shop", () => ({ line: "4 orders to pack" }));
    await tileSummary(suite, "shop");
    net.answer("shop", () => json(500, { error: "server_error" }));
    clock.advance(10 * 60_000);
    expect(await tileSummary(suite, "shop")).toEqual({ state: "stale", line: "4 orders to pack", asOf: "2026-12-15T02:00:00.000Z" });
    net.answer("shop", () => ({ line: 5 }));
    expect((await tileSummary(suite, "shop")).state).toBe("stale");
  });

  it("gives up after the timeout", async () => {
    net.answer("hr", () => new Promise(() => {}) as never);
    const started = Date.now();
    expect(await tileSummary(testSuite(db, env, net, clock), "hr", { timeoutMs: 30 })).toEqual({ state: "down", line: null, asOf: null });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("a long line is cut", async () => {
    net.answer("book", () => ({ line: "x".repeat(500) }));
    expect((await tileSummary(testSuite(db, env, net, clock), "book")).line).toHaveLength(120);
  });
});
