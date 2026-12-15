// SPEC-07 section 8, test 7 (this app's side): booking events, the Use picker,
// movements.booking_code, the finished-booking prompt and costs by booking code.
import { beforeEach, describe, expect, it } from "vitest";
import { bookingCosts, dismissPrompt, finishedPrompts, pickerBookings } from "@/lib/bookings";
import type { Db } from "@/lib/db-core";
import { listMovements } from "@/lib/movements";
import { postReceipt, postUse } from "@/lib/stock";
import { eventsRoute, suiteRoute } from "@/lib/suite/routes";
import { defineSuite, type Suite } from "@/lib/suite/suite";
import { ENDPOINTS } from "@/lib/suite-endpoints";
import { EVENT_SOURCES, makeHandlers } from "@/lib/suite-handlers";
import { suiteDb } from "@/lib/suite-link";
import { fixture, OWNER, STAFF, type Fixture } from "./helpers";
import { envelope, network, runtime, signedRequest, SUITE_ENV } from "./suite-helpers";

const q = (n: number) => Math.round(n * 1000);
const TODAY = "2026-12-15";

let f: Fixture;
let suite: Suite;
let post: (request: Request) => Promise<Response>;

const booking = (over: Record<string, unknown> = {}) => ({
  code: "VW-2612-0004", date: "2026-12-20", start: "08:00", end: "14:00", ends_next_day: false, package: "Function Room A", guests: 45, status: "confirmed", ...over,
});
const send = async (type: string, payload: unknown, eventId?: string) => post(await signedRequest("book", "POST", "/api/suite/events", envelope("book", type, payload, eventId)));
const refs = (db: Db) => db.all<Record<string, unknown>>("select * from bookings_ref order by code");

beforeEach(async () => {
  f = await fixture();
  const net = network();
  suite = defineSuite({ app: "stock", version: "0.1.0", db: () => suiteDb(f.db), env: { NODE_ENV: "test", ...SUITE_ENV }, fetch: net.fetch, schedule: () => {} });
  post = eventsRoute(suite, { allow: EVENT_SOURCES, handlers: makeHandlers(() => runtime(net)) });
});

describe("SPEC-07 test 7: booking events", () => {
  it("keeps code, date, times, package, guests and status, and nothing else that is sent", async () => {
    const response = await send("booking.confirmed", { ...booking(), guest_name: "Juana Sample", mobile: "09170000001", email: "guest@example.com", payment_reference: "GC-12345" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, duplicate: false });
    const rows = await refs(f.db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "VW-2612-0004", date: "2026-12-20", start_time: "08:00", end_time: "14:00", ends_next_day: false, package: "Function Room A", guests: 45, status: "confirmed" });
    const everything = JSON.stringify([rows, await f.db.all("select * from suite_inbox")]);
    for (const secret of ["Juana", "09170000001", "guest@example.com", "GC-12345"]) expect(everything).not.toContain(secret);
  });

  it("follows changed, cancelled and completed; the same event delivered twice is handled once", async () => {
    await send("booking.confirmed", booking());
    await send("booking.changed", booking({ date: "2026-12-21", guests: 50 }));
    expect((await refs(f.db))[0]).toMatchObject({ date: "2026-12-21", guests: 50, status: "confirmed" });
    const again = await send("booking.cancelled", booking({ date: "2026-12-21", status: "cancelled" }), "11111111-1111-4111-8111-111111111111");
    expect(await again.json()).toEqual({ ok: true, duplicate: false });
    const twice = await send("booking.confirmed", booking(), "11111111-1111-4111-8111-111111111111"); // same id: ignored whatever it says
    expect(await twice.json()).toEqual({ ok: true, duplicate: true });
    expect((await refs(f.db))[0]).toMatchObject({ status: "cancelled", date: "2026-12-21" });
    await send("booking.completed", booking({ code: "VW-2612-0002", date: "2026-12-14", status: "completed" }));
    expect((await refs(f.db)).map((r) => [r.code, r.status])).toEqual([["VW-2612-0002", "completed"], ["VW-2612-0004", "cancelled"]]);
  });

  it("rejects a booking event that cannot be understood (422), an unsigned one and one from the wrong app (401)", async () => {
    expect((await send("booking.confirmed", { code: "", date: "20 December" })).status).toBe(422);
    expect((await send("booking.exploded", booking())).status).toBe(422);
    const unsigned = new Request("https://stock.test/api/suite/events", { method: "POST", body: JSON.stringify(envelope("book", "booking.confirmed", booking())) });
    expect((await post(unsigned)).status).toBe(401);
    const fromKpi = await signedRequest("kpi", "POST", "/api/suite/events", envelope("kpi", "booking.confirmed", booking()));
    expect((await post(fromKpi)).status).toBe(401);
    expect(await refs(f.db)).toHaveLength(0);
  });

  it("the Use picker lists bookings from 3 days back to 7 days ahead, soonest first, without cancelled ones", async () => {
    const dates: [string, string, string][] = [
      ["VW-2612-0001", "2026-12-11", "confirmed"], // 4 days back: too old
      ["VW-2612-0002", "2026-12-12", "completed"], // 3 days back: in
      ["VW-2612-0003", "2026-12-15", "confirmed"],
      ["VW-2612-0005", "2026-12-22", "confirmed"], // 7 days ahead: in
      ["VW-2612-0006", "2026-12-23", "confirmed"], // 8 days ahead: too far
      ["VW-2612-0007", "2026-12-16", "cancelled"],
      ["VW-2612-0008", "2026-12-15", "confirmed"],
    ];
    for (const [code, date, status] of dates) await send(status === "completed" ? "booking.completed" : status === "cancelled" ? "booking.cancelled" : "booking.confirmed", booking({ code, date, status, start: code.endsWith("8") ? "07:00" : "08:00" }));
    const options = await pickerBookings(f.db, TODAY);
    expect(options.map((o) => o.code)).toEqual(["VW-2612-0002", "VW-2612-0008", "VW-2612-0003", "VW-2612-0005"]);
    expect(options[0]).toEqual({ code: "VW-2612-0002", date: "2026-12-12", start: "08:00", package: "Function Room A", status: "completed" });
  });

  it("a use with a known booking code stores it; free text is still allowed and stores no code", async () => {
    await send("booking.confirmed", booking());
    const soap = await f.addItem({ name: "Soap" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(20), unitCost: 5 }] });
    await postUse(f.db, STAFF, { purpose: "event", refNo: " vw-2612-0004 ", lines: [{ itemId: soap, qty: q(3) }] });
    await postUse(f.db, STAFF, { purpose: "event", refNo: "walk-in party", lines: [{ itemId: soap, qty: q(1) }] });
    await postUse(f.db, STAFF, { purpose: "event", refNo: "VW-2612-0099", lines: [{ itemId: soap, qty: q(1) }] }); // not a booking we know
    await postUse(f.db, STAFF, { purpose: "pool", lines: [{ itemId: soap, qty: q(1) }] });
    const uses = (await f.db.all<{ ref_no: string | null; booking_code: string | null }>("select ref_no, booking_code from movements where type = 'use' order by id"));
    expect(uses).toEqual([
      { ref_no: "VW-2612-0004", booking_code: "VW-2612-0004" },
      { ref_no: "walk-in party", booking_code: null },
      { ref_no: "VW-2612-0099", booking_code: null },
      { ref_no: null, booking_code: null },
    ]);
    // The movements list can be narrowed to one booking.
    const list = await listMovements(f.db, "owner", { booking: "VW-2612-0004" });
    expect(list.total).toBe(1);
    expect(list.rows[0]).toMatchObject({ qtyDelta: -3000, bookingCode: "VW-2612-0004" });
  });

  it("a completed booking prompts until a use is posted for it, or it is dismissed", async () => {
    await send("booking.confirmed", booking({ code: "VW-2612-0001", date: "2026-12-13" }));
    await send("booking.confirmed", booking({ code: "VW-2612-0002", date: "2026-12-14" }));
    expect(await finishedPrompts(f.db)).toEqual([]);
    await send("booking.completed", booking({ code: "VW-2612-0001", date: "2026-12-13", status: "completed" }));
    await send("booking.completed", booking({ code: "VW-2612-0002", date: "2026-12-14", status: "completed" }));
    expect((await finishedPrompts(f.db)).map((p) => p.code)).toEqual(["VW-2612-0001", "VW-2612-0002"]);

    const soap = await f.addItem({ name: "Soap" });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(20), unitCost: 5 }] });
    await postUse(f.db, STAFF, { purpose: "event", refNo: "VW-2612-0001", lines: [{ itemId: soap, qty: q(2) }] });
    expect((await finishedPrompts(f.db)).map((p) => p.code)).toEqual(["VW-2612-0002"]);

    await dismissPrompt(f.db, STAFF, "VW-2612-0002");
    expect(await finishedPrompts(f.db)).toEqual([]);
    expect((await refs(f.db))[1]).toMatchObject({ code: "VW-2612-0002", prompt_dismissed_by: "Sam" });
  });

  it("costs by booking code match hand-worked figures", async () => {
    await send("booking.confirmed", booking({ code: "VW-2612-0004" }));
    await send("booking.confirmed", booking({ code: "VW-2612-0005" }));
    await send("booking.confirmed", booking({ code: "VW-2612-0006" }));
    const soap = await f.addItem({ name: "Soap" });
    const water = await f.addItem({ name: "Water" });
    // Soap: 10 at 5.00 then 10 at 7.00 -> average 6.00. Water: 24 at 7.25.
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 5 }, { itemId: water, qty: q(24), unitCost: 7.25 }] });
    await postReceipt(f.db, OWNER, { lines: [{ itemId: soap, qty: q(10), unitCost: 7 }] });
    // Booking 0004: 3 soap (18.00) + 6 water (43.50) = 61.50, two movements.
    await postUse(f.db, STAFF, { purpose: "event", refNo: "VW-2612-0004", lines: [{ itemId: soap, qty: q(3) }, { itemId: water, qty: q(6) }] });
    // Booking 0005: 2 soap = 12.00, then 1.5 water = 10.875 -> 10.88; total 22.88, two movements.
    await postUse(f.db, STAFF, { purpose: "guest_rooms", refNo: "VW-2612-0005", lines: [{ itemId: soap, qty: q(2) }] });
    await postUse(f.db, STAFF, { purpose: "guest_rooms", refNo: "VW-2612-0005", lines: [{ itemId: water, qty: q(1.5) }] });
    await postUse(f.db, STAFF, { purpose: "pool", refNo: "no booking", lines: [{ itemId: soap, qty: q(5) }] });

    expect(await bookingCosts(f.db, ["VW-2612-0004", "VW-2612-0005", "VW-2612-0006", "VW-9999-0001"], "https://stock.test")).toEqual([
      { code: "VW-2612-0004", value_centavos: 6150, movements: 2, url: "https://stock.test/movements?booking=VW-2612-0004" },
      { code: "VW-2612-0005", value_centavos: 2288, movements: 2, url: "https://stock.test/movements?booking=VW-2612-0005" },
      { code: "VW-2612-0006", value_centavos: 0, movements: 0, url: "https://stock.test/movements?booking=VW-2612-0006" },
    ]);

    // The signed endpoint: book only, at most 50 codes.
    const GET = suiteRoute(suite, ENDPOINTS.bookingCosts, ENDPOINTS.bookingCosts.handler);
    const ok = await GET(await signedRequest("book", "GET", "/api/suite/bookings/costs?codes=VW-2612-0004,VW-9999-0001"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ costs: [{ code: "VW-2612-0004", value_centavos: 6150, movements: 2, url: "https://stock.test/movements?booking=VW-2612-0004" }] });
    expect((await GET(await signedRequest("shop", "GET", "/api/suite/bookings/costs?codes=VW-2612-0004"))).status).toBe(401);
    expect((await GET(new Request("https://stock.test/api/suite/bookings/costs?codes=VW-2612-0004"))).status).toBe(401);
    const many = Array.from({ length: 51 }, (_, i) => `VW-2612-${String(i + 1).padStart(4, "0")}`).join(",");
    expect((await GET(await signedRequest("book", "GET", `/api/suite/bookings/costs?codes=${many}`))).status).toBe(400);
    expect((await GET(await signedRequest("book", "GET", "/api/suite/bookings/costs"))).status).toBe(400);
  });
});
