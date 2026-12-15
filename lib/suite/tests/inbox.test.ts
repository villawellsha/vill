import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handleEvent, type SuiteHandlers } from "../inbox";
import { SuiteReject, type SuiteEnvelope } from "../types";
import { freshDb, makeClock, runtime, things, type TestDb } from "./helpers";

// SPEC-07 section 8, test 3.

let db: TestDb;
const clock = makeClock();
const stock = () => runtime("stock", clock);

beforeAll(async () => {
  db = await freshDb();
});
afterAll(() => db.close());
beforeEach(() => db.reset());

let n = 0;
function event(type = "booking.confirmed", payload: unknown = { code: "VW-2612-0004" }): SuiteEnvelope {
  n += 1;
  return { event_id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, source: "book", type, created_at: clock.now().toISOString(), payload };
}

const handlers: SuiteHandlers = {
  "booking.confirmed": async (tx, e) => {
    await tx.run("insert into app_things (label) values ($1)", [(e.payload as { code: string }).code]);
  },
  "order.placed": async (tx, e) => {
    await tx.run("insert into app_things (label) values ($1)", ["half done"]);
    const sku = (e.payload as { sku: string }).sku;
    if (sku !== "SOAP-01") throw new SuiteReject(`Unknown SKU ${sku}`);
  },
  "booking.changed": async (tx) => {
    await tx.run("insert into app_things (label) values ($1)", ["half done"]);
    throw new Error("database hiccup");
  },
};

const inbox = () => db.all<{ event_id: string; source: string; type: string; result: string }>("select event_id, source, type, result from suite_inbox order by received_at, event_id");

describe("inbox", () => {
  it("handles an event and records it", async () => {
    const e = event();
    expect(await handleEvent(db, e, handlers, stock())).toEqual({ status: 200, body: { ok: true, duplicate: false } });
    expect(await things(db)).toEqual(["VW-2612-0004"]);
    expect(await inbox()).toEqual([{ event_id: e.event_id, source: "book", type: "booking.confirmed", result: "ok" }]);
  });

  it("the same event_id delivered twice is handled once", async () => {
    const e = event();
    await handleEvent(db, e, handlers, stock());
    expect(await handleEvent(db, e, handlers, stock())).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(await handleEvent(db, { ...e, payload: { code: "DIFFERENT" } }, handlers, stock())).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(await things(db)).toEqual(["VW-2612-0004"]);
    expect(await inbox()).toHaveLength(1);
  });

  it("the same event delivered several times at once is handled once", async () => {
    const e = event();
    const results = await Promise.all([1, 2, 3, 4].map(() => handleEvent(db, e, handlers, stock())));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.status === 200 && r.body.duplicate === false)).toHaveLength(1);
    expect(await things(db)).toEqual(["VW-2612-0004"]);
  });

  it("answers 422 for a type it has no handler for", async () => {
    const e = event("payroll.run");
    expect(await handleEvent(db, e, handlers, stock())).toEqual({ status: 422, body: { error: "rejected", reason: "Unknown event type payroll.run" } });
    expect(await things(db)).toEqual([]);
    expect((await inbox())[0]).toMatchObject({ event_id: e.event_id, result: "rejected: Unknown event type payroll.run" });
  });

  it("answers 422 with the reason when the handler throws SuiteReject, and undoes what the handler did", async () => {
    const e = event("order.placed", { sku: "SOAP-99" });
    expect(await handleEvent(db, e, handlers, stock())).toEqual({ status: 422, body: { error: "rejected", reason: "Unknown SKU SOAP-99" } });
    expect(await things(db)).toEqual([]);
    expect((await inbox())[0].result).toBe("rejected: Unknown SKU SOAP-99");
  });

  it("a rejected event sent again (Retry now) is judged again, and once accepted is handled once", async () => {
    const e = event("order.placed", { sku: "SOAP-99" });
    await handleEvent(db, e, handlers, stock());
    expect((await handleEvent(db, e, handlers, stock())).status).toBe(422);
    const fixed: SuiteHandlers = { "order.placed": async (tx) => void (await tx.run("insert into app_things (label) values ($1)", ["sold"])) };
    expect(await handleEvent(db, e, fixed, stock())).toEqual({ status: 200, body: { ok: true, duplicate: false } });
    expect(await handleEvent(db, e, fixed, stock())).toEqual({ status: 200, body: { ok: true, duplicate: true } });
    expect(await things(db)).toEqual(["sold"]);
    expect(await inbox()).toEqual([{ event_id: e.event_id, source: "book", type: "order.placed", result: "ok" }]);
  });

  it("a handler that crashes answers 500, undoes its work and leaves the event to be delivered again", async () => {
    const e = event("booking.changed");
    expect(await handleEvent(db, e, handlers, stock())).toEqual({ status: 500, body: { error: "server_error" } });
    expect(await things(db)).toEqual([]);
    expect(await inbox()).toEqual([]);
    const working: SuiteHandlers = { "booking.changed": async (tx) => void (await tx.run("insert into app_things (label) values ($1)", ["changed"])) };
    expect((await handleEvent(db, e, working, stock())).status).toBe(200);
    expect(await things(db)).toEqual(["changed"]);
  });

  it("answers 400 for something that is not an event envelope", async () => {
    for (const bad of [null, "text", {}, { event_id: "", source: "book", type: "x", payload: {} }, { event_id: "abc", source: "nobody", type: "x", payload: {} }, { event_id: "abc", source: "book", type: 7, payload: {} }]) {
      expect(await handleEvent(db, bad, handlers, stock())).toEqual({ status: 400, body: { error: "bad_request" } });
    }
    expect(await inbox()).toEqual([]);
  });

  it("accepts the built-in suite.test event without any handler", async () => {
    const e = event("suite.test", {});
    expect(await handleEvent(db, e, {}, stock())).toEqual({ status: 200, body: { ok: true, duplicate: false } });
    expect((await inbox())[0]).toMatchObject({ type: "suite.test", result: "ok" });
  });
});
