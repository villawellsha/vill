import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db-core";
import { saveWeek } from "@/lib/entries";
import { commitImport } from "@/lib/import";
import { missingNotices } from "@/lib/kpi/alarms";
import { loadDataset } from "@/lib/kpi/series";
import { autoCount, ensureSuiteMetrics, fetchNow, lastCompletedWeek, METRIC_SOURCE, pullsForWeek, runPull, runScheduledPull, scheduleMissedPull, SUITE_METRIC_DEFS, takeAutomatic, weekAutoInfo } from "@/lib/pull";
import { readSuiteConfig } from "@/lib/suite/config";
import { guardSuiteRequest } from "@/lib/suite/guard";
import { entriesOf, json, makeClock, stubNetwork, suiteEnv, suiteFreshDb, testSuite, type Clock, type Network } from "./suite-helpers";
import { put } from "./helpers";

// SPEC-07 section 8, test 13: the weekly pull. The four source apps are an injected fetch.

const WEEK = "2026-12-07"; // the last completed week on the test clock
const CURRENT = "2026-12-14";

const BOOK = { revenue: 64000, cash_collected: 58000, enquiries: 41, reservations: 15, confirmed: 9, bookings_held: 8, weekend_slots_pct: 83.3, cancellations: 1, overdue_balances: 0 };
const STOCK = { direct_costs: 18250, shop_cogs: 2100, losses_value: 340, low_stock_items: 6 };
const SHOP = { shop_revenue: 5400, shop_orders: 12 };
const HR = { attendance_pct: 96.5, late_count: 3 };

const reply = (values: Record<string, unknown>, extra: Record<string, unknown> = {}) => (call: { path: string }) => ({
  week: new URL(`https://x${call.path}`).searchParams.get("week"),
  complete: true,
  values,
  ...extra,
});

let db: Db;
let net: Network;
let clock: Clock;
const env = suiteEnv();

function allUp() {
  net.answer("book", reply(BOOK));
  net.answer("stock", reply(STOCK));
  net.answer("shop", reply(SHOP));
  net.answer("hr", reply(HR));
}

beforeEach(async () => {
  db = await suiteFreshDb();
  await ensureSuiteMetrics(db, readSuiteConfig("kpi", env));
  net = stubNetwork();
  clock = makeClock();
});

describe("metric definitions for the suite", () => {
  it("adds the seven new metrics, each with its source app, and marks the existing automatic ones", async () => {
    expect(SUITE_METRIC_DEFS.map((m) => m.key).sort()).toEqual(["attendance_pct", "late_count", "losses_value", "low_stock_items", "shop_cogs", "shop_orders", "shop_revenue"]);
    const rows = await db.all<{ key: string; source_app: string | null }>("select key, source_app from metrics order by key");
    expect(rows).toHaveLength(24);
    for (const row of rows) expect(row.source_app, row.key).toBe(METRIC_SOURCE[row.key] ?? null);
    // Staff pay, utilities, marketing and other expenses have no source and stay manual.
    for (const key of ["opex_payroll", "opex_utilities", "opex_marketing", "opex_other", "gross_margin_pct", "conversion_pct", "avg_booking_value"]) {
      expect(METRIC_SOURCE[key]).toBeUndefined();
    }
    expect(Object.keys(METRIC_SOURCE)).toHaveLength(17);
  });

  it("is safe to run again, and adds only the metrics of apps that have an address", async () => {
    await ensureSuiteMetrics(db, readSuiteConfig("kpi", env));
    expect(await db.all("select 1 from metrics")).toHaveLength(24);
    const fresh = await suiteFreshDb();
    await ensureSuiteMetrics(fresh, readSuiteConfig("kpi", suiteEnv({ SUITE_URL_HR: undefined, SUITE_URL_SHOP: undefined })));
    const keys = (await fresh.all<{ key: string }>("select key from metrics where id > 17 order by key")).map((r) => r.key);
    expect(keys).toEqual(["losses_value", "low_stock_items", "shop_cogs"]);
  });
});

describe("KPI pull", () => {
  it("asks each source app for the week with a signed GET and writes the values with source auto", async () => {
    allUp();
    const suite = testSuite(db, env, net, clock);
    const result = await runPull(db, suite, WEEK);

    expect(net.calls.map((c) => `${c.app} ${c.path}`).sort()).toEqual(["book", "hr", "shop", "stock"].map((app) => `${app} /api/suite/kpi?week=${WEEK}`));
    for (const call of net.calls) {
      const request = new Request(call.url, { headers: call.headers });
      // What the receiving app's guard would say: signed by kpi, inside the time window.
      expect(await guardSuiteRequest(request, { allow: ["kpi"] }, { config: readSuiteConfig("book", env), now: clock.now })).toMatchObject({ ok: true, caller: "kpi" });
    }
    expect(result.outcomes.map((o) => [o.app, o.status, o.written])).toEqual([["book", "ok", 9], ["stock", "ok", 4], ["shop", "ok", 2], ["hr", "ok", 2]]);

    const entries = await entriesOf(db, WEEK);
    expect(entries).toHaveLength(17);
    expect(entries.every((e) => e.source === "auto")).toBe(true);
    expect(Object.fromEntries(entries.map((e) => [e.key, e.value]))).toEqual({ ...BOOK, ...STOCK, ...SHOP, ...HR });
    expect((await pullsForWeek(db, WEEK)).map((p) => [p.app, p.status, p.reason, p.fetched_at])).toEqual(
      ["book", "hr", "shop", "stock"].map((app) => [app, "ok", null, "2026-12-15T02:00:00.000Z"]),
    );
    expect(await autoCount(db, WEEK)).toEqual({ auto: 17, total: 17 });
  });

  it("a second pull replaces the automatic values", async () => {
    allUp();
    const suite = testSuite(db, env, net, clock);
    await runPull(db, suite, WEEK);
    net.answer("book", reply({ ...BOOK, revenue: 70500, enquiries: 44 }));
    clock.advance(6 * 3600_000);
    await runPull(db, suite, WEEK);
    const entries = Object.fromEntries((await entriesOf(db, WEEK)).map((e) => [e.key, e]));
    expect(entries.revenue).toMatchObject({ value: 70500, source: "auto" });
    expect(entries.enquiries).toMatchObject({ value: 44, source: "auto" });
    expect(await db.all("select 1 from entries where week_start = $1", [WEEK])).toHaveLength(17);
    const info = await weekAutoInfo(db, WEEK);
    expect(info.get("revenue")).toEqual({ source: "auto", auto: { value: 70500, fetchedAt: "2026-12-15T08:00:00.000Z" } });
  });

  it("never overwrites a value typed by hand or imported from CSV, and keeps the automatic figure beside it", async () => {
    await saveWeek(db, { week: WEEK, values: { revenue: "61,000" }, note: "" }, CURRENT);
    await commitImport(db, `week_start,metric_key,value\n${WEEK},enquiries,38\n`, CURRENT);
    allUp();
    const suite = testSuite(db, env, net, clock);
    const first = await runPull(db, suite, WEEK);
    expect(first.outcomes[0]).toMatchObject({ app: "book", written: 7, kept: 2 });
    await runPull(db, suite, WEEK);

    const entries = Object.fromEntries((await entriesOf(db, WEEK)).map((e) => [e.key, e]));
    expect(entries.revenue).toMatchObject({ value: 61000, source: "manual" });
    expect(entries.enquiries).toMatchObject({ value: 38, source: "csv" });
    expect(entries.cash_collected).toMatchObject({ value: 58000, source: "auto" });
    const info = await weekAutoInfo(db, WEEK);
    expect(info.get("revenue")).toMatchObject({ source: "manual", auto: { value: 64000 } });
    expect(info.get("enquiries")).toMatchObject({ source: "csv", auto: { value: 41 } });
    expect(await autoCount(db, WEEK)).toEqual({ auto: 15, total: 17 });
  });

  it("a value typed over an automatic one becomes manual and then survives the next pull", async () => {
    allUp();
    const suite = testSuite(db, env, net, clock);
    await runPull(db, suite, WEEK);
    // The entry form sends every field back: unchanged ones stay automatic.
    const typed = Object.fromEntries((await entriesOf(db, WEEK)).map((e) => [e.key, String(e.value)]));
    await saveWeek(db, { week: WEEK, values: { ...typed, revenue: "66000" }, note: "" }, CURRENT);
    let entries = Object.fromEntries((await entriesOf(db, WEEK)).map((e) => [e.key, e]));
    expect(entries.revenue).toMatchObject({ value: 66000, source: "manual" });
    expect(entries.cash_collected).toMatchObject({ value: 58000, source: "auto" });
    await runPull(db, suite, WEEK);
    entries = Object.fromEntries((await entriesOf(db, WEEK)).map((e) => [e.key, e]));
    expect(entries.revenue).toMatchObject({ value: 66000, source: "manual" });
  });

  it("'Use automatic' swaps a manual value for the stored automatic figure, for the Owner's chosen metric only", async () => {
    await put(db, "revenue", WEEK, 61000);
    await put(db, "enquiries", WEEK, 38);
    allUp();
    await runPull(db, testSuite(db, env, net, clock), WEEK);
    expect(await takeAutomatic(db, WEEK, "revenue")).toBe(64000);
    const entries = Object.fromEntries((await entriesOf(db, WEEK)).map((e) => [e.key, e]));
    expect(entries.revenue).toMatchObject({ value: 64000, source: "auto" });
    expect(entries.enquiries).toMatchObject({ value: 38, source: "manual" });
    await expect(takeAutomatic(db, WEEK, "opex_payroll")).rejects.toThrow(/no automatic figure/i);
    await expect(takeAutomatic(db, "2026-12-08", "revenue")).rejects.toThrow();
  });

  it("an app that does not answer leaves its metrics missing, with the reason on the amber notice", async () => {
    net.answer("stock", reply(STOCK));
    net.answer("shop", () => json(500, { error: "server_error" }));
    net.answer("hr", () => new Response("<html>login</html>", { status: 200 }));
    // book has no answer at all: the connection fails.
    const suite = testSuite(db, env, net, clock);
    const result = await runPull(db, suite, WEEK);

    expect(Object.fromEntries(result.outcomes.map((o) => [o.app, [o.status, o.reason]]))).toEqual({
      book: ["failed", "booking system did not answer"],
      stock: ["ok", null],
      shop: ["failed", "shop answered with an error (status 500)"],
      hr: ["failed", "HR system sent an answer that could not be read"],
    });
    expect((await entriesOf(db, WEEK)).map((e) => e.key).sort()).toEqual(Object.keys(STOCK).sort());
    expect(Object.fromEntries((await pullsForWeek(db, WEEK)).map((p) => [p.app, p.status]))).toEqual({ book: "failed", stock: "ok", shop: "failed", hr: "failed" });

    const notices = Object.fromEntries(missingNotices(await loadDataset(db), WEEK).map((n) => [n.metric.key, n.text]));
    expect(notices.revenue).toBe("No data for Booking revenue this week: booking system did not answer");
    expect(notices.shop_orders).toBe("No data for Shop orders this week: shop answered with an error (status 500)");
    expect(notices.late_count).toBe("No data for Late arrivals this week: HR system sent an answer that could not be read");
    // A manual metric with no source keeps the plain notice; a week nobody tried to pull has no reason.
    expect(notices.opex_payroll).toBe("No data for Staff pay this week");
    expect(missingNotices(await loadDataset(db), "2026-11-30").find((n) => n.metric.key === "revenue")?.text).toBe("No data for Booking revenue this week");
    expect(notices.direct_costs).toBeUndefined();
  });

  it("a timeout, a refused signature and an unfinished week each give a plain reason and store nothing", async () => {
    net.answer("book", () => new Promise(() => {}) as never);
    net.answer("stock", () => json(401, { error: "unauthorized" }));
    net.answer("shop", reply(SHOP, { complete: false }));
    net.answer("hr", reply(HR, { week: "2026-11-30" }));
    const suite = testSuite(db, env, net, clock);
    const result = await runPull(db, suite, WEEK, { timeoutMs: 20 });
    expect(Object.fromEntries(result.outcomes.map((o) => [o.app, o.reason]))).toEqual({
      book: "booking system did not answer",
      stock: "inventory system refused the request (check SUITE_SECRET and both clocks)",
      shop: "shop says the week is not finished yet",
      hr: "HR system sent an answer that could not be read",
    });
    expect(await entriesOf(db, WEEK)).toEqual([]);
  });

  it("when an app that answered before is down, its earlier automatic values stay and the failure is recorded", async () => {
    allUp();
    const suite = testSuite(db, env, net, clock);
    await runPull(db, suite, WEEK);
    net.answer("book", () => "down");
    clock.advance(3600_000);
    await runPull(db, suite, WEEK);
    expect(await entriesOf(db, WEEK)).toHaveLength(17);
    const book = (await pullsForWeek(db, WEEK)).find((p) => p.app === "book");
    expect(book).toMatchObject({ status: "failed", reason: "booking system did not answer", fetched_at: "2026-12-15T03:00:00.000Z" });
    // Nothing is missing, so there is no notice to hang the reason on.
    expect(missingNotices(await loadDataset(db), WEEK).filter((n) => METRIC_SOURCE[n.metric.key])).toEqual([]);
  });

  it("a metric the app leaves out is missing, never zero; one it stops sending loses its automatic value", async () => {
    allUp();
    net.answer("book", reply({ revenue: 64000 }));
    const suite = testSuite(db, env, net, clock);
    await runPull(db, suite, WEEK);
    expect((await entriesOf(db, WEEK)).filter((e) => METRIC_SOURCE[e.key] === "book")).toEqual([{ key: "revenue", value: 64000, source: "auto" }]);
    await put(db, "enquiries", WEEK, 38); // typed by hand: untouched by what follows
    net.answer("book", reply({ cash_collected: 100 }));
    await runPull(db, suite, WEEK);
    expect((await entriesOf(db, WEEK)).filter((e) => METRIC_SOURCE[e.key] === "book")).toEqual([
      { key: "cash_collected", value: 100, source: "auto" },
      { key: "enquiries", value: 38, source: "manual" },
    ]);
    expect((await weekAutoInfo(db, WEEK)).get("revenue")).toBeUndefined();
  });

  it("ignores keys that belong to another app, unknown keys and values that are not usable numbers", async () => {
    allUp();
    net.answer("shop", reply({ shop_revenue: 5400, shop_orders: "12", revenue: 999999, opex_payroll: 1, mystery: 4, gross_margin_pct: 50 }));
    net.answer("hr", reply({ attendance_pct: -3, late_count: Number.NaN }));
    const suite = testSuite(db, env, net, clock);
    const result = await runPull(db, suite, WEEK);
    const entries = Object.fromEntries((await entriesOf(db, WEEK)).map((e) => [e.key, e.value]));
    expect(entries.revenue).toBe(64000);
    expect(entries.shop_revenue).toBe(5400);
    for (const key of ["shop_orders", "opex_payroll", "attendance_pct", "late_count", "mystery"]) expect(entries[key]).toBeUndefined();
    expect(result.outcomes.find((o) => o.app === "shop")).toMatchObject({ status: "ok", written: 1 });
  });

  it("does not write to an archived metric", async () => {
    await db.run("update metrics set active = false where key = 'late_count'");
    allUp();
    await runPull(db, testSuite(db, env, net, clock), WEEK);
    expect((await entriesOf(db, WEEK)).map((e) => e.key)).not.toContain("late_count");
  });

  it("refuses a week that is not a Monday or is not over yet, without asking anyone", async () => {
    allUp();
    const suite = testSuite(db, env, net, clock);
    await expect(runPull(db, suite, "2026-12-08")).rejects.toThrow(/not a Monday/);
    await expect(runPull(db, suite, CURRENT)).rejects.toThrow(/not over yet/);
    await expect(runPull(db, suite, "2026-12-21")).rejects.toThrow();
    expect(net.calls).toHaveLength(0);
  });

  it("an app with no address is skipped: no request, no record, no reason", async () => {
    allUp();
    const partial = suiteEnv({ SUITE_URL_SHOP: undefined, SUITE_URL_HR: undefined });
    const result = await runPull(db, testSuite(db, partial, net, clock), WEEK);
    expect(result.outcomes.map((o) => o.app)).toEqual(["book", "stock"]);
    expect(net.calls.map((c) => c.app).sort()).toEqual(["book", "stock"]);
    expect((await pullsForWeek(db, WEEK)).map((p) => p.app)).toEqual(["book", "stock"]);
    expect(missingNotices(await loadDataset(db), WEEK).find((n) => n.metric.key === "shop_orders")?.text).toBe("No data for Shop orders this week");
  });
});

describe("when the pull runs", () => {
  it("the Monday job pulls the week just ended; the noon job asks again only the apps that failed", async () => {
    net.answer("book", reply(BOOK));
    net.answer("stock", reply(STOCK));
    net.answer("hr", reply(HR));
    clock.set("2026-12-13T22:00:00.000Z"); // Monday 14 December, 6:00 AM in Manila
    const suite = testSuite(db, env, net, clock);
    expect(lastCompletedWeek(clock.now())).toBe(WEEK);
    const morning = await runScheduledPull(db, suite);
    expect(morning.week).toBe(WEEK);
    expect(morning.outcomes.map((o) => [o.app, o.status])).toEqual([["book", "ok"], ["stock", "ok"], ["shop", "failed"], ["hr", "ok"]]);

    net.calls.length = 0;
    net.answer("shop", reply(SHOP));
    clock.set("2026-12-14T04:00:00.000Z"); // 12:00 noon
    const noon = await runScheduledPull(db, suite);
    expect(net.calls.map((c) => c.app)).toEqual(["shop"]);
    expect(noon.outcomes).toMatchObject([{ app: "shop", status: "ok", written: 2 }]);
    expect(await entriesOf(db, WEEK)).toHaveLength(17);

    net.calls.length = 0;
    expect((await runScheduledPull(db, suite)).outcomes).toEqual([]);
    expect(net.calls).toHaveLength(0);
  });

  it("a missed Monday pull runs when the Owner next opens the dashboard, once", async () => {
    allUp();
    const suite = testSuite(db, env, net, clock); // Tuesday: both cron runs were missed
    const tasks: (() => Promise<unknown>)[] = [];
    const schedule = (task: () => Promise<unknown>) => void tasks.push(task);

    expect(await scheduleMissedPull(db, suite, schedule)).toBe(true);
    expect(net.calls).toHaveLength(0); // nothing is asked while the page renders
    await tasks[0]();
    expect(await entriesOf(db, WEEK)).toHaveLength(17);

    expect(await scheduleMissedPull(db, suite, schedule)).toBe(false);
    expect(tasks).toHaveLength(1);
  });

  it("the lazy pull asks only the apps with no record for the week, and leaves recorded failures to 'Fetch now' and the noon job", async () => {
    net.answer("book", reply(BOOK));
    const some = testSuite(db, suiteEnv({ SUITE_URL_STOCK: undefined, SUITE_URL_SHOP: undefined }), net, clock);
    await runPull(db, some, WEEK); // book ok, hr failed
    const tasks: (() => Promise<unknown>)[] = [];
    expect(await scheduleMissedPull(db, some, (t) => void tasks.push(t))).toBe(false);

    allUp();
    net.calls.length = 0;
    const all = testSuite(db, env, net, clock);
    expect(await scheduleMissedPull(db, all, (t) => void tasks.push(t))).toBe(true);
    await tasks[0]();
    expect(net.calls.map((c) => c.app).sort()).toEqual(["shop", "stock"]);
  });

  it("'Fetch now' pulls any past week again from every linked app and says what happened in plain words", async () => {
    allUp();
    net.answer("hr", () => "down");
    const suite = testSuite(db, env, net, clock);
    const older = "2026-11-23";
    const result = await fetchNow(db, suite, older);
    expect(result).toEqual({ ok: true, message: "15 values fetched from 3 systems. HR system did not answer." });
    expect(await entriesOf(db, older)).toHaveLength(15);

    await expect(fetchNow(db, suite, CURRENT)).rejects.toThrow(/not over yet/);
    net.answer("book", () => "down");
    net.answer("stock", () => "down");
    net.answer("shop", () => "down");
    expect(await fetchNow(db, suite, older)).toEqual({
      ok: false,
      message: "Nothing could be fetched. Booking system did not answer. Inventory system did not answer. Shop did not answer. HR system did not answer.",
    });
    const off = testSuite(db, suiteEnv({ SUITE_URL_BOOK: undefined, SUITE_URL_STOCK: undefined, SUITE_URL_SHOP: undefined, SUITE_URL_HR: undefined }), net, clock);
    expect(await fetchNow(db, off, older)).toEqual({ ok: false, message: "No other system is linked to the dashboard, so there is nothing to fetch." });
  });
});
