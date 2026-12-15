import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureSchema, type Db } from "@/lib/db-core";
import { openPglite } from "@/lib/db-pglite";
import { missingNotices } from "@/lib/kpi/alarms";
import { loadDataset } from "@/lib/kpi/series";
import { launcherStaff, openTile, tileSummary, tilesFor } from "@/lib/launcher";
import { ensureSuiteMetrics, fetchNow, linkedSources, runScheduledPull, scheduleMissedPull } from "@/lib/pull";
import { SCHEMA } from "@/lib/schema";
import { seed } from "@/lib/seed";
import { accessDecision } from "@/lib/suite-access";
import { ALONE, json, makeClock, stubNetwork, suiteEnv, suiteFreshDb, testSuite, type Network } from "./suite-helpers";

// SPEC-07 section 8, test 15: with every SUITE_URL_* unset the app stands alone.
// (The other half of test 15, the original test files passing unchanged, is the
// rest of this folder: they run in the same `npm test`.)

describe("standing alone: no SUITE_URL_* is set", () => {
  let db: Db;
  let net: Network;
  const clock = makeClock();
  const globalFetch = vi.fn(async () => json(200, {}));

  beforeEach(async () => {
    db = await suiteFreshDb();
    await seed(db, "2026-12-15");
    net = stubNetwork();
    vi.stubGlobal("fetch", globalFetch);
    globalFetch.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("makes no outbound request from anything a page does", async () => {
    const suite = testSuite(db, ALONE, net, clock);
    const config = suite.runtime().config;
    expect(linkedSources(config)).toEqual([]);

    // Dashboard and entry page: the lazy pull.
    const tasks: unknown[] = [];
    expect(await scheduleMissedPull(db, suite, (t) => void tasks.push(t))).toBe(false);
    expect(tasks).toHaveLength(0);
    // The cron job and "Fetch now".
    expect((await runScheduledPull(db, suite)).outcomes).toEqual([]);
    expect((await fetchNow(db, suite, "2026-12-07")).ok).toBe(false);
    // The launcher: name picker, tiles, summaries, opening a tile.
    expect(await launcherStaff(suite)).toEqual({ names: [], state: "off", asOf: null });
    expect(tilesFor("owner", config).map((t) => t.app)).toEqual(["kpi"]);
    expect(tilesFor("staff", config)).toEqual([]);
    for (const app of ["book", "stock", "shop", "hr"] as const) {
      expect(await tileSummary(suite, app)).toEqual({ state: "off", line: null, asOf: null });
      expect(await openTile(suite, { role: "owner", name: "A" }, app)).toBe("/suite?notice=no-access");
    }
    // The status page, the header banner, a delivery run.
    const status = await suite.status({ check: true });
    expect(status.neighbours).toEqual([]);
    expect(await suite.failedEvents()).toBe(0);
    expect(await suite.drain()).toMatchObject({ sent: 0 });
    expect(await suite.sendTest("book")).toMatchObject({ ok: false });

    expect(net.calls).toHaveLength(0);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("adds no metric, writes no automatic value and changes no notice", async () => {
    const before = await db.all("select * from metrics order by id");
    const noticesBefore = missingNotices(await loadDataset(db), "2026-12-07").map((n) => n.text);
    const suite = testSuite(db, ALONE, net, clock);
    await ensureSuiteMetrics(db, suite.runtime().config);
    await runScheduledPull(db, suite);
    expect(await db.all("select * from metrics order by id")).toEqual(before);
    expect(before).toHaveLength(17);
    expect(await db.all("select 1 from entries where source = 'auto'")).toEqual([]);
    expect(await db.all("select 1 from suite_pulls")).toEqual([]);
    expect(missingNotices(await loadDataset(db), "2026-12-07").map((n) => n.text)).toEqual(noticesBefore);
  });

  it("the app's own two-password login decides access exactly as before", () => {
    expect(accessDecision({ own: null, suite: null }, "/")).toEqual({ redirect: "/login" });
    expect(accessDecision({ own: null, suite: null }, "/login")).toBe("next");
    expect(accessDecision({ own: "owner", suite: null }, "/login")).toEqual({ redirect: "/" });
    expect(accessDecision({ own: "viewer", suite: null }, "/metrics")).toEqual({ redirect: "/" });
  });

  it("with SUITE_SECRET unset as well, nothing is sent even when addresses are set", async () => {
    const suite = testSuite(db, suiteEnv({ SUITE_SECRET: undefined }), net, clock);
    await ensureSuiteMetrics(db, suite.runtime().config);
    const result = await runScheduledPull(db, suite);
    expect(result.outcomes.every((o) => o.status === "failed" && o.reason === "SUITE_SECRET is not set on the dashboard")).toBe(true);
    expect(await launcherStaff(suite)).toMatchObject({ names: [], state: "off" });
    expect(net.calls).toHaveLength(0);
    expect(globalFetch).not.toHaveBeenCalled();
  });
});

describe("an existing database gains the suite columns and tables on the next boot", () => {
  it("adds metrics.source_app, the entry source 'auto' and the new tables without touching the data", async () => {
    const db = await openPglite();
    // The schema exactly as it was before SPEC-07 (first release).
    const old = SCHEMA.filter((s) => /create table if not exists (app_meta|metrics|targets_override|entries|notes|login_attempts)\b/.test(s)).map((s) =>
      s.replace("source_app text check (source_app in ('book','stock','shop','hr')),", "").replace("('manual','csv','auto')", "('manual','csv')"),
    );
    expect(old).toHaveLength(6);
    for (const statement of old) await db.run(statement);
    await db.run("insert into metrics (key, name, unit, direction, category, kind, aggregation, placement) values ('revenue', 'Booking revenue', 'peso', 'up', 'revenue', 'entered', 'sum', 'scorecard'), ('opex_other', 'Other', 'peso', 'down', 'cost', 'entered', 'sum', 'none')");
    await db.run("insert into entries (metric_id, week_start, value, source) values (1, '2026-12-07', 5, 'manual')");
    await expect(db.run("insert into entries (metric_id, week_start, value, source) values (1, '2026-11-30', 5, 'auto')")).rejects.toThrow();
    await db.run("insert into app_meta (id) values (1)");

    await ensureSchema(db);
    await ensureSchema(db); // every boot runs it again
    expect(await db.all("select key, source_app from metrics order by id")).toEqual([
      { key: "revenue", source_app: "book" },
      { key: "opex_other", source_app: null },
    ]);
    await db.run("insert into entries (metric_id, week_start, value, source) values (1, '2026-11-30', 5, 'auto')");
    await expect(db.run("insert into entries (metric_id, week_start, value, source) values (1, '2026-11-23', 5, 'guess')")).rejects.toThrow();
    expect(await db.all("select week_start, source from entries order by week_start")).toEqual([
      { week_start: "2026-11-30", source: "auto" },
      { week_start: "2026-12-07", source: "manual" },
    ]);
    for (const table of ["suite_outbox", "suite_inbox", "suite_nonces", "suite_cache", "suite_checks", "suite_pulls", "auto_values"]) {
      expect(await db.all(`select 1 from ${table}`)).toEqual([]);
    }
    await db.close();
  });
});
