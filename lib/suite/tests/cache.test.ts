import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asOfLabel, cachedRead, suiteRead } from "../cache";
import { freshDb, jsonResponse, makeClock, MIN, runtime, stubNetwork, type Clock, type TestDb } from "./helpers";

// SPEC-07 section 4.3: last good answer, kept in a table, shown with an "as of" time.

let db: TestDb;
let clock: Clock;

beforeAll(async () => {
  db = await freshDb();
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.reset();
  clock = makeClock("2026-12-15T02:42:00.000Z");
});

describe("cachedRead", () => {
  it("returns a fresh answer and remembers it", async () => {
    expect(await cachedRead(db, "k", async () => ({ n: 1 }), { now: clock.now })).toEqual({ data: { n: 1 }, asOf: "2026-12-15T02:42:00.000Z", stale: false });
  });

  it("falls back to the last good answer, marked stale, when the fetcher throws or returns nothing", async () => {
    await cachedRead(db, "k", async () => ({ n: 1 }), { now: clock.now });
    clock.advance(30 * MIN);
    const down = await cachedRead<{ n: number }>(db, "k", async () => {
      throw new Error("down");
    }, { now: clock.now });
    expect(down).toEqual({ data: { n: 1 }, asOf: "2026-12-15T02:42:00.000Z", stale: true });
    expect(await cachedRead<{ n: number }>(db, "k", async () => null, { now: clock.now })).toMatchObject({ data: { n: 1 }, stale: true });
    expect(asOfLabel(down.asOf)).toMatch(/^10:42\s?AM$/i);
  });

  it("returns empty, without throwing, when there is no answer and no copy", async () => {
    expect(await cachedRead(db, "none", async () => { throw new Error("down"); })).toEqual({ data: null, asOf: null, stale: false });
  });

  it("with maxAgeMs, does not ask again while the copy is young", async () => {
    let asked = 0;
    const fetcher = async () => ({ n: ++asked });
    await cachedRead(db, "k", fetcher, { now: clock.now, maxAgeMs: 10 * MIN });
    clock.advance(9 * MIN);
    expect(await cachedRead(db, "k", fetcher, { now: clock.now, maxAgeMs: 10 * MIN })).toMatchObject({ data: { n: 1 }, stale: false });
    clock.advance(MIN);
    expect(await cachedRead(db, "k", fetcher, { now: clock.now, maxAgeMs: 10 * MIN })).toMatchObject({ data: { n: 2 }, stale: false });
    expect(asked).toBe(2);
  });

  it("does not throw when the cache table itself cannot be used", async () => {
    const broken = { ...db, get: async () => { throw new Error("db down"); }, run: async () => { throw new Error("db down"); } };
    expect(await cachedRead(broken, "k", async () => ({ n: 5 }), { now: clock.now })).toMatchObject({ data: { n: 5 }, stale: false });
  });
});

describe("suiteRead", () => {
  it("asks the neighbour with a signed GET and falls back when it is down", async () => {
    const net = stubNetwork();
    net.respond(() => jsonResponse(200, { staff: [{ display_name: "Maria S." }] }));
    const rt = runtime("book", clock, net);
    expect(await suiteRead(db, rt, "hr", "/api/suite/staff")).toMatchObject({ data: { staff: [{ display_name: "Maria S." }] }, stale: false });
    expect(net.calls[0].method).toBe("GET");
    expect(net.calls[0].headers["x-suite-app"]).toBe("book");
    net.respond(() => jsonResponse(500, {}));
    expect(await suiteRead(db, rt, "hr", "/api/suite/staff")).toMatchObject({ data: { staff: [{ display_name: "Maria S." }] }, stale: true });
  });

  it("does not remember an answer the caller's check refuses", async () => {
    const net = stubNetwork();
    net.respond(() => jsonResponse(200, { unexpected: true }));
    const result = await suiteRead(db, runtime("book", clock, net), "hr", "/api/suite/staff", { validate: (j) => Array.isArray((j as { staff?: unknown }).staff) });
    expect(result).toEqual({ data: null, asOf: null, stale: false });
    expect(await db.all("select key from suite_cache")).toEqual([]);
  });

  it("makes no request and returns nothing when the target's address is unset", async () => {
    const net = stubNetwork();
    await suiteRead(db, runtime("book", clock, net), "hr", "/api/suite/staff");
    const off = await suiteRead(db, runtime("book", clock, net, { SUITE_URL_HR: undefined }), "hr", "/api/suite/staff");
    expect(off).toEqual({ data: null, asOf: null, stale: false });
    expect(net.calls).toHaveLength(1);
  });
});
