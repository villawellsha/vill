import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { guardSuiteRequest } from "../guard";
import { drainOutbox, enqueueEvent, retryFailed } from "../outbox";
import type { SuiteEnvelope } from "../types";
import { DAY, freshDb, HOUR, jsonResponse, makeClock, MIN, outbox, runtime, stubNetwork, things, type Call, type Clock, type Network, type TestDb } from "./helpers";

// SPEC-07 section 8, test 2 (with the SUITE-NOTES change: no timer, drainOutbox is called).

let db: TestDb;
let clock: Clock;
let net: Network;
const book = () => runtime("book", clock, net);
const envelope = (call: Call) => JSON.parse(call.body) as SuiteEnvelope;
const iso = (ms: number) => new Date(clock.now().getTime() + ms).toISOString();

beforeAll(async () => {
  db = await freshDb();
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.reset();
  clock = makeClock();
  net = stubNetwork();
});

async function queue(target: "stock" | "shop" | "hr", n: number) {
  return db.tx((t) => enqueueEvent(t, { target, type: "booking.confirmed", payload: { n } }, book()));
}

describe("writing the event", () => {
  it("is written in the same transaction as the change that caused it", async () => {
    const id = await db.tx(async (t) => {
      await t.run("insert into app_things (label) values ($1)", ["booking 1"]);
      return enqueueEvent(t, { target: "stock", type: "booking.confirmed", payload: { code: "VW-1" } }, book());
    });
    expect(await things(db)).toEqual(["booking 1"]);
    const rows = await outbox(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ event_id: id, target: "stock", type: "booking.confirmed", status: "pending", attempts: 0, sent_at: null });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("disappears with the change on rollback", async () => {
    await expect(
      db.tx(async (t) => {
        await t.run("insert into app_things (label) values ($1)", ["booking 2"]);
        await enqueueEvent(t, { target: "stock", type: "booking.confirmed", payload: { code: "VW-2" } }, book());
        throw new Error("the change failed");
      }),
    ).rejects.toThrow("the change failed");
    expect(await things(db)).toEqual([]);
    expect(await outbox(db)).toEqual([]);
  });

  it("queues nothing for a target whose address is unset (that link is switched off)", async () => {
    const rt = runtime("book", clock, net, { SUITE_URL_STOCK: undefined });
    expect(await db.tx((t) => enqueueEvent(t, { target: "stock", type: "booking.confirmed", payload: {} }, rt))).toBeNull();
    expect(await outbox(db)).toEqual([]);
    await drainOutbox(db, rt);
    expect(net.calls).toHaveLength(0);
  });
});

describe("sending", () => {
  it("posts a signed envelope the receiver's guard accepts, then marks the event sent", async () => {
    let accepted = false;
    net.respond(async (call) => {
      const result = await guardSuiteRequest(new Request(call.url, { method: call.method, headers: call.headers, body: call.body }), { allow: ["book"] }, runtime("stock", clock));
      accepted = result.ok;
      return result.ok ? jsonResponse(200, { ok: true, duplicate: false }) : result.response;
    });
    const id = await queue("stock", 1);
    const result = await drainOutbox(db, book());
    expect(accepted).toBe(true);
    expect(result).toMatchObject({ enabled: true, sent: 1, failed: 0 });
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0].url).toBe("https://stock.test/api/suite/events");
    expect(net.calls[0].method).toBe("POST");
    expect(envelope(net.calls[0])).toEqual({ event_id: id, source: "book", type: "booking.confirmed", created_at: clock.now().toISOString(), payload: { n: 1 } });
    expect((await outbox(db))[0]).toMatchObject({ status: "sent", attempts: 1, sent_at: clock.now().toISOString(), last_error: null });
    await drainOutbox(db, book());
    expect(net.calls).toHaveLength(1);
  });

  it("sends nothing while SUITE_SECRET is unset, and keeps the events for later", async () => {
    await queue("stock", 1);
    const off = runtime("book", clock, net, { SUITE_SECRET: undefined });
    expect(await drainOutbox(db, off)).toMatchObject({ enabled: false, sent: 0 });
    expect(net.calls).toHaveLength(0);
    expect((await outbox(db))[0]).toMatchObject({ status: "pending", attempts: 0 });
    await drainOutbox(db, book());
    expect((await outbox(db))[0].status).toBe("sent");
  });

  it("two drains running at once send an event once", async () => {
    net.respond(async () => {
      await new Promise((r) => setTimeout(r, 40));
      return jsonResponse(200, { ok: true, duplicate: false });
    });
    await queue("stock", 1);
    await queue("stock", 2);
    await Promise.all([drainOutbox(db, book()), drainOutbox(db, book()), drainOutbox(db, book())]);
    await drainOutbox(db, book());
    expect(net.calls.map((c) => envelope(c).payload)).toEqual([{ n: 1 }, { n: 2 }]);
    expect((await outbox(db)).map((r) => r.status)).toEqual(["sent", "sent"]);
  });

  it("does not throw when the neighbour is unreachable", async () => {
    net.respond(() => {
      throw new TypeError("fetch failed");
    });
    await queue("stock", 1);
    await expect(drainOutbox(db, book())).resolves.toMatchObject({ sent: 0, deferred: 1 });
    expect((await outbox(db))[0]).toMatchObject({ status: "pending", attempts: 1 });
  });
});

describe("retrying", () => {
  it("follows the schedule: 1, 5, 15, 60 minutes, then every 6 hours, and fails after 7 days", async () => {
    net.respond(() => jsonResponse(500, { error: "down" }));
    await queue("stock", 1);
    const created = clock.now().getTime();
    await drainOutbox(db, book());
    expect(net.calls).toHaveLength(1);

    const steps = [1 * MIN, 5 * MIN, 15 * MIN, 60 * MIN, 6 * HOUR, 6 * HOUR, 6 * HOUR];
    for (let i = 0; i < steps.length; i++) {
      const row = (await outbox(db))[0];
      expect(row).toMatchObject({ status: "pending", attempts: i + 1, next_try_at: iso(steps[i]) });
      expect(row.last_error).toBeTruthy();
      clock.advance(steps[i] - 1000);
      await drainOutbox(db, book());
      expect(net.calls).toHaveLength(i + 1); // not due yet
      clock.advance(1000);
      await drainOutbox(db, book());
      expect(net.calls).toHaveLength(i + 2);
    }

    let guardCount = 0;
    while ((await outbox(db))[0].status === "pending" && guardCount++ < 60) {
      clock.advance(6 * HOUR);
      await drainOutbox(db, book());
    }
    const row = (await outbox(db))[0];
    expect(row.status).toBe("failed");
    expect(row.last_error).toBeTruthy();
    const age = clock.now().getTime() - created;
    expect(age).toBeGreaterThanOrEqual(7 * DAY);
    expect(age).toBeLessThan(7 * DAY + 6 * HOUR + MIN);

    const callsSoFar = net.calls.length;
    clock.advance(DAY);
    await drainOutbox(db, book());
    expect(net.calls).toHaveLength(callsSoFar);
  });

  it("delivers on a later try once the neighbour is back", async () => {
    net.respond(() => jsonResponse(503, {}));
    await queue("stock", 1);
    await drainOutbox(db, book());
    net.respond(() => jsonResponse(200, { ok: true, duplicate: false }));
    clock.advance(MIN);
    await drainOutbox(db, book());
    expect((await outbox(db))[0]).toMatchObject({ status: "sent", attempts: 2, last_error: null });
  });

  it("does not retry a 422: the event fails at once with the receiver's reason", async () => {
    net.respond(() => jsonResponse(422, { error: "rejected", reason: "Unknown SKU SOAP-99" }));
    await queue("stock", 1);
    expect(await drainOutbox(db, book())).toMatchObject({ sent: 0, failed: 1 });
    expect((await outbox(db))[0]).toMatchObject({ status: "failed", attempts: 1, last_error: "Unknown SKU SOAP-99" });
    clock.advance(7 * DAY);
    await drainOutbox(db, book());
    expect(net.calls).toHaveLength(1);
  });

  it("a 401 or a 400 is retried, not failed (a wrong secret or clock can be fixed)", async () => {
    net.respond(() => jsonResponse(401, { error: "unauthorized" }));
    await queue("stock", 1);
    await drainOutbox(db, book());
    expect((await outbox(db))[0]).toMatchObject({ status: "pending", attempts: 1 });
  });

  it("retryFailed puts failed events back in the queue", async () => {
    net.respond(() => jsonResponse(422, { error: "rejected", reason: "no" }));
    await queue("stock", 1);
    await drainOutbox(db, book());
    net.respond(() => jsonResponse(200, { ok: true, duplicate: false }));
    clock.advance(30 * DAY);
    expect(await retryFailed(db, book())).toBe(1);
    expect((await outbox(db))[0]).toMatchObject({ status: "pending", attempts: 0 });
    await drainOutbox(db, book());
    expect((await outbox(db))[0].status).toBe("sent");
    expect(net.calls).toHaveLength(2);
    expect(envelope(net.calls[1]).event_id).toBe(envelope(net.calls[0]).event_id);
  });
});

describe("order and independence", () => {
  it("keeps events to one target in order: a stuck event holds back the ones behind it", async () => {
    await queue("stock", 1);
    await queue("stock", 2);
    await queue("stock", 3);
    net.respond(() => jsonResponse(500, {}));
    await drainOutbox(db, book());
    expect(net.calls.map((c) => envelope(c).payload)).toEqual([{ n: 1 }]);
    expect((await outbox(db)).map((r) => [r.status, r.attempts])).toEqual([["pending", 1], ["pending", 0], ["pending", 0]]);

    await drainOutbox(db, book()); // the first is waiting for its retry time: nothing overtakes it
    expect(net.calls).toHaveLength(1);

    net.respond(() => jsonResponse(200, { ok: true, duplicate: false }));
    clock.advance(MIN);
    await drainOutbox(db, book());
    expect(net.calls.map((c) => envelope(c).payload)).toEqual([{ n: 1 }, { n: 1 }, { n: 2 }, { n: 3 }]);
    expect((await outbox(db)).map((r) => r.status)).toEqual(["sent", "sent", "sent"]);
  });

  it("an event that failed for good no longer holds back the ones behind it", async () => {
    await queue("stock", 1);
    await queue("stock", 2);
    net.respond((call) => (envelope(call).payload as { n: number }).n === 1 ? jsonResponse(422, { error: "rejected", reason: "bad" }) : jsonResponse(200, { ok: true, duplicate: false }));
    await drainOutbox(db, book());
    expect((await outbox(db)).map((r) => r.status)).toEqual(["failed", "sent"]);
  });

  it("a failure for one target does not hold back another", async () => {
    await queue("stock", 1);
    await queue("shop", 2);
    await queue("stock", 3);
    await queue("hr", 4);
    net.respond((call) => (call.url.startsWith("https://stock.test") ? jsonResponse(500, {}) : jsonResponse(200, { ok: true, duplicate: false })));
    const result = await drainOutbox(db, book());
    expect(result).toMatchObject({ sent: 2, deferred: 1 });
    expect((await outbox(db)).map((r) => [r.target, r.status])).toEqual([["stock", "pending"], ["shop", "sent"], ["stock", "pending"], ["hr", "sent"]]);
  });

  it("a neighbour that never answers does not stop delivery to the others", async () => {
    await queue("stock", 1);
    await queue("shop", 2);
    net.respond((call) => (call.url.startsWith("https://stock.test") ? new Promise<Response>(() => {}) : jsonResponse(200, { ok: true, duplicate: false })));
    await drainOutbox(db, book(), { timeoutMs: 50 });
    expect((await outbox(db)).map((r) => [r.target, r.status])).toEqual([["stock", "pending"], ["shop", "sent"]]);
  });
});
