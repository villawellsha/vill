import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cancelBooking, completeBooking } from "@/lib/bookings";
import { writeTx, type Db } from "@/lib/db-core";
import { recordPayment, rejectPayment, submitGuestPayment, verifyPayment } from "@/lib/payments";
import { readSuiteConfig } from "@/lib/suite/config";
import { drainOutbox, failedEventCount } from "@/lib/suite/outbox";
import { defineSuite } from "@/lib/suite/suite";
import { pesoCentavos, readOnLeave, readStaffNames, readSuppliesUsed } from "@/lib/suite-reads";
import { book, NOW, villaDb } from "./helpers";
import { json, outbox, stubFetch, SUITE_SECRET, SUITE_URLS, suiteEnv, type Call } from "./suite-helpers";

// SPEC-07 section 6.2 (book side) and 6.5 (book side); section 8 test 7 and
// the outbox half of test 2 as it applies to bookings.

let db: Db;
const firstPayment = async (bookingId: number) => (await db.get<{ id: number }>("select id from payments where booking_id = $1 order by id limit 1", [bookingId]))!.id;
const statusOf = async (bookingId: number) => (await db.get<{ status: string }>("select status from bookings where id = $1", [bookingId]))!.status;

beforeEach(async () => {
  suiteEnv();
  db = await villaDb();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("booking events for the stockroom", () => {
  it("verifying the first payment queues booking.confirmed with exactly the contract's payload", async () => {
    const b = await book(db, "fra", "Day", "2026-12-20", { guests: 45, name: "Juana Sample", mobile: "09171234567", email: "juana@example.com", notes: "Surprise party", reference: "GCASHREF0001" });
    expect(await outbox(db)).toEqual([]); // a pending booking is not the stockroom's business
    await verifyPayment(db, await firstPayment(b.id), NOW);
    const rows = await outbox(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ target: "stock", type: "booking.confirmed", status: "pending" });
    expect(rows[0].payload).toBe(
      '{"code":"VW-2612-0001","date":"2026-12-20","start":"08:00","end":"14:00","ends_next_day":false,"package":"Function Room A","guests":45,"status":"confirmed"}',
    );
  });

  it("a staff booking paid in cash, or saved as confirmed, queues the event in the transaction that creates it", async () => {
    const cash = await book(db, "frb", "Day", "2026-12-20", { source: "staff", paymentMethod: "cash" });
    const gcash = await book(db, "frb", "Night", "2026-12-20", { source: "staff", confirmNow: true });
    const waiting = await book(db, "corp", undefined, "2026-12-21", { source: "staff" }); // GCash, not yet checked
    expect(await statusOf(cash.id)).toBe("confirmed");
    expect(await statusOf(waiting.id)).toBe("pending");
    expect((await outbox(db)).map((r) => [r.type, JSON.parse(r.payload).code])).toEqual([["booking.confirmed", cash.code], ["booking.confirmed", gcash.code]]);
  });

  it("a payment recorded by staff confirms a pending booking and queues the event once; later payments queue nothing", async () => {
    const b = await book(db, "fra", "Day", "2026-12-20");
    await recordPayment(db, b.id, { kind: "deposit", amount: 5000, method: "cash" }, NOW);
    expect(await statusOf(b.id)).toBe("confirmed");
    await verifyPayment(db, await firstPayment(b.id), NOW);
    await recordPayment(db, b.id, { kind: "damage_deposit", amount: 5000, method: "cash" }, NOW);
    await submitGuestPayment(db, b.id, "balance", "BALANCEREF01", NOW).catch(() => {});
    expect((await outbox(db)).map((r) => r.type)).toEqual(["booking.confirmed"]);
  });

  it("cancelling a confirmed booking queues booking.cancelled; cancelling or rejecting a pending one queues nothing", async () => {
    const confirmed = await book(db, "fra", "Day", "2026-12-20", { source: "staff", paymentMethod: "cash" });
    const pending = await book(db, "frb", "Day", "2026-12-20");
    const rejected = await book(db, "frb", "Night", "2026-12-20");
    await cancelBooking(db, confirmed.id, "Guest asked to cancel.", NOW);
    await cancelBooking(db, pending.id, "Guest asked to cancel.", NOW);
    await rejectPayment(db, await firstPayment(rejected.id), NOW);
    expect(await statusOf(rejected.id)).toBe("cancelled");
    const rows = await outbox(db);
    expect(rows.map((r) => r.type)).toEqual(["booking.confirmed", "booking.cancelled"]); // in the order they happened
    expect(JSON.parse(rows[1].payload)).toEqual({
      code: confirmed.code, date: "2026-12-20", start: "08:00", end: "14:00", ends_next_day: false, package: "Function Room A", guests: 40, status: "cancelled",
    });
  });

  it("marking a booking completed queues booking.completed; an overnight stay says it ends the next day", async () => {
    const b = await book(db, "room", undefined, "2026-12-05", { source: "staff", paymentMethod: "cash", guests: 3 });
    await completeBooking(db, b.id, new Date("2026-12-06T05:00:00Z"));
    const rows = await outbox(db);
    expect(rows.map((r) => r.type)).toEqual(["booking.confirmed", "booking.completed"]);
    expect(JSON.parse(rows[1].payload)).toEqual({
      code: b.code, date: "2026-12-05", start: "14:00", end: "12:00", ends_next_day: true, package: "Overnight Room", guests: 3, status: "completed",
    });
  });

  it("the event is part of the change: when the transaction rolls back, both are gone", async () => {
    const b = await book(db, "fra", "Day", "2026-12-20");
    const payment = await firstPayment(b.id);
    await expect(
      writeTx(db, async (t) => {
        await verifyPayment(t, payment, NOW);
        expect(await outbox(t)).toHaveLength(1); // written inside the same transaction
        throw new Error("something failed after the change");
      }),
    ).rejects.toThrow("something failed");
    expect(await statusOf(b.id)).toBe("pending");
    expect(await outbox(db)).toEqual([]);
    // A rule that refuses the change queues nothing either.
    await expect(completeBooking(db, b.id, NOW)).rejects.toThrow();
    expect(await outbox(db)).toEqual([]);
  });

  it("no event carries a guest's name, mobile, email, note, or anything about a payment", async () => {
    const guest = { name: "Juana Halimbawa", mobile: "09179876543", email: "juana.h@example.com", notes: "Allergic to peanuts", occasion: "Birthday", reference: "PAYREF778899" };
    const a = await book(db, "fra", "Day", "2026-12-20", guest);
    await verifyPayment(db, await firstPayment(a.id), NOW);
    await recordPayment(db, a.id, { kind: "balance", amount: 5000, method: "gcash", reference: "PAYREF112233", note: "Paid by her sister Ana" }, NOW);
    await cancelBooking(db, a.id, "Juana Halimbawa called to cancel", NOW);
    const b = await book(db, "frb", "Day", "2026-12-01", { ...guest, reference: "PAYREF445566", source: "staff", confirmNow: true, staffName: "Liza B." });
    await completeBooking(db, b.id, new Date("2026-12-01T03:00:00Z"));
    const rows = await outbox(db);
    expect(rows.map((r) => r.type)).toEqual(["booking.confirmed", "booking.cancelled", "booking.confirmed", "booking.completed"]);
    for (const row of rows) {
      const payload = JSON.parse(row.payload);
      expect(Object.keys(payload)).toEqual(["code", "date", "start", "end", "ends_next_day", "package", "guests", "status"]);
      expect(row.payload).not.toMatch(/Juana|Halimbawa|0917|9876543|example\.com|peanut|Birthday|PAYREF|sister|Liza|5000|10000|6000|deposit|balance|gcash|cash/i);
    }
  });

  it("delivery posts the signed envelope to the stockroom and nothing in it identifies the guest", async () => {
    const b = await book(db, "fra", "Day", "2026-12-20", { name: "Pedro Demo", mobile: "09181112222", reference: "PAYREF000111" });
    await verifyPayment(db, await firstPayment(b.id), NOW);
    const calls = stubFetch();
    const result = await drainOutbox(db, { config: readSuiteConfig("book") });
    expect(result).toMatchObject({ sent: 1, deferred: 0, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://stock.test/api/suite/events");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers["x-suite-app"]).toBe("book");
    expect(calls[0].headers["x-suite-signature"]).toMatch(/^[0-9a-f]{64}$/);
    const envelope = JSON.parse(calls[0].body);
    expect(Object.keys(envelope).sort()).toEqual(["created_at", "event_id", "payload", "source", "type"]);
    expect(envelope).toMatchObject({ source: "book", type: "booking.confirmed", payload: { code: b.code, status: "confirmed" } });
    expect(calls[0].body).not.toMatch(/Pedro|Demo|0918|PAYREF/);
    expect((await outbox(db))[0].status).toBe("sent");
  });

  it("an event the stockroom can never accept is marked failed at once (this is what turns the header banner red)", async () => {
    const b = await book(db, "fra", "Day", "2026-12-20", { source: "staff", paymentMethod: "cash" });
    stubFetch(() => json(422, { error: "rejected", reason: "Unknown event type." }));
    await drainOutbox(db, { config: readSuiteConfig("book") });
    expect((await outbox(db))[0].status).toBe("failed");
    expect(await failedEventCount(db)).toBe(1);
    expect(await statusOf(b.id)).toBe("confirmed"); // the booking itself is untouched
  });

  it("the stockroom being down never stops a booking change: the event waits", async () => {
    stubFetch(() => {
      throw new TypeError("fetch failed");
    });
    const b = await book(db, "fra", "Day", "2026-12-20", { source: "staff", paymentMethod: "cash" });
    await cancelBooking(db, b.id, "Guest asked to cancel.", NOW);
    expect(await statusOf(b.id)).toBe("cancelled");
    const result = await drainOutbox(db, { config: readSuiteConfig("book") });
    expect(result).toMatchObject({ sent: 0, deferred: 1, failed: 0 });
    expect((await outbox(db)).map((r) => r.status)).toEqual(["pending", "pending"]); // still in order, nothing lost
  });

  it("with SUITE_URL_STOCK unset nothing is queued and bookings behave exactly as before", async () => {
    suiteEnv({ urls: { SUITE_URL_HR: "https://hr.test" } });
    const b = await book(db, "fra", "Day", "2026-12-20", { source: "staff", paymentMethod: "cash" });
    await cancelBooking(db, b.id, "Guest asked to cancel.", NOW);
    expect(await statusOf(b.id)).toBe("cancelled");
    expect(await outbox(db)).toEqual([]);
  });
});

// ── Reads from the neighbours ─────────────────────────────────────────────

function reader(respond: (call: Call) => Response | Promise<Response>, env: Record<string, string> = { ...SUITE_URLS }, clock = { t: Date.parse("2026-12-15T02:42:00Z") }) {
  const calls: Call[] = [];
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => void (headers[key] = value));
    const call = { url: String(input), method: init?.method ?? "GET", headers, body: "" };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  const suite = defineSuite({ app: "book", version: "test", db: () => db, env: { NODE_ENV: "test", SUITE_SECRET, ...env }, fetch: fake, now: () => new Date(clock.t) });
  return { suite, calls, clock };
}

const down = () => {
  throw new TypeError("fetch failed");
};

describe("supplies used, read from the stockroom", () => {
  const costs = { costs: [{ code: "VW-2612-0004", value_centavos: 128450, movements: 3, url: "https://stock.test/movements?booking=VW-2612-0004" }] };

  it("shows the peso figure the stockroom answered, with the link to its movements", async () => {
    const { suite, calls } = reader(() => json(200, costs));
    expect(await readSuppliesUsed(suite, "VW-2612-0004")).toEqual({
      state: "ok", centavos: 128450, movements: 3, url: "https://stock.test/movements?booking=VW-2612-0004", asOf: "2026-12-15T02:42:00.000Z", stale: false,
    });
    expect(pesoCentavos(128450)).toBe("₱1,284.50");
    expect(pesoCentavos(5)).toBe("₱0.05");
    expect(pesoCentavos(2000000)).toBe("₱20,000.00");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://stock.test/api/suite/bookings/costs?codes=VW-2612-0004");
    expect(calls[0].headers["x-suite-app"]).toBe("book");
    expect(calls[0].url).not.toMatch(/name|mobile/);
  });

  it("a booking the stockroom has nothing for shows as nothing recorded", async () => {
    const { suite } = reader(() => json(200, { costs: [] }));
    expect(await readSuppliesUsed(suite, "VW-2612-0009")).toMatchObject({ state: "none", stale: false });
  });

  it("when the stockroom does not answer, the last good figure is shown with its time; with none remembered, a calm notice", async () => {
    let answer: () => Response = () => json(200, costs);
    const { suite, clock } = reader(() => answer());
    await readSuppliesUsed(suite, "VW-2612-0004");
    answer = down as never;
    clock.t += 3 * 3600_000;
    expect(await readSuppliesUsed(suite, "VW-2612-0004")).toEqual({
      state: "ok", centavos: 128450, movements: 3, url: "https://stock.test/movements?booking=VW-2612-0004", asOf: "2026-12-15T02:42:00.000Z", stale: true,
    });
    expect(await readSuppliesUsed(suite, "VW-2612-0005")).toEqual({ state: "down" });
    // A page from a proxy, or an answer of the wrong shape, counts as no answer.
    answer = () => new Response("<html>login</html>", { status: 200 });
    expect(await readSuppliesUsed(suite, "VW-2612-0005")).toEqual({ state: "down" });
    answer = () => json(200, { costs: [{ code: "VW-2612-0005", value_centavos: "a lot" }] });
    expect(await readSuppliesUsed(suite, "VW-2612-0005")).toEqual({ state: "down" });
  });

  it("a link that does not point at the stockroom is not shown as a link", async () => {
    const { suite } = reader(() => json(200, { costs: [{ code: "VW-2612-0004", value_centavos: 100, movements: 1, url: "https://elsewhere.test/movements" }] }));
    expect(await readSuppliesUsed(suite, "VW-2612-0004")).toMatchObject({ state: "ok", centavos: 100, url: null });
  });

  it("with SUITE_URL_STOCK unset the link is off and no request is made", async () => {
    const { suite, calls } = reader(() => json(200, costs), { SUITE_URL_HR: "https://hr.test" });
    expect(await readSuppliesUsed(suite, "VW-2612-0004")).toEqual({ state: "off" });
    expect(calls).toEqual([]);
  });
});

describe("on leave and the staff list, read from HR", () => {
  it("the day view gets the display names of who is on leave", async () => {
    const { suite, calls } = reader(() => json(200, { date: "2026-12-15", on_leave: [{ display_name: "Maria S." }, { display_name: "Jose R." }] }));
    expect(await readOnLeave(suite, "2026-12-15")).toEqual({ state: "ok", names: ["Maria S.", "Jose R."], asOf: "2026-12-15T02:42:00.000Z", stale: false });
    expect(calls[0].url).toBe("https://hr.test/api/suite/on-leave?date=2026-12-15");
  });

  it("HR not answering shows the remembered list with its time, or a calm notice; HR switched off shows nothing", async () => {
    let answer: () => Response = () => json(200, { date: "2026-12-15", on_leave: [{ display_name: "Maria S." }] });
    const { suite } = reader(() => answer());
    await readOnLeave(suite, "2026-12-15");
    answer = down as never;
    expect(await readOnLeave(suite, "2026-12-15")).toMatchObject({ state: "ok", names: ["Maria S."], stale: true });
    expect(await readOnLeave(suite, "2026-12-16")).toEqual({ state: "down" });
    const off = reader(() => json(200, {}), { SUITE_URL_STOCK: "https://stock.test" });
    expect(await readOnLeave(off.suite, "2026-12-15")).toEqual({ state: "off" });
    expect(off.calls).toEqual([]);
  });

  it("the name picker uses the staff list for an hour without asking again, then refreshes", async () => {
    let staff = [
      { employee_no: "E-0007", display_name: "Maria S.", department: "Admin", position: "HR Officer" },
      { employee_no: "E-0003", display_name: "Ana D.", department: "Operations", position: "Operations Associate" },
    ];
    const { suite, calls, clock } = reader(() => json(200, { staff }));
    expect(await readStaffNames(suite)).toEqual(["Ana D.", "Maria S."]);
    clock.t += 59 * 60_000;
    expect(await readStaffNames(suite)).toEqual(["Ana D.", "Maria S."]);
    expect(calls).toHaveLength(1);
    // A resigned employee disappears at the next refresh.
    staff = [staff[0]];
    clock.t += 2 * 60_000;
    expect(await readStaffNames(suite)).toEqual(["Maria S."]);
    expect(calls).toHaveLength(2);
  });

  it("with HR down or switched off the picker is empty, so the form falls back to free text", async () => {
    expect(await readStaffNames(reader(down as never).suite)).toEqual([]);
    const off = reader(() => json(200, { staff: [] }), {});
    expect(await readStaffNames(off.suite)).toEqual([]);
    expect(off.calls).toEqual([]);
  });
});
