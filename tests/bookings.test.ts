import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cancelBooking, completeBooking, createBooking, findBookingByToken, hashToken, nextStatus, renewToken } from "@/lib/bookings";
import { RuleError } from "@/lib/db-core";
import { rejectPayment, verifyPayment } from "@/lib/payments";
import type { Booking } from "@/lib/types";
import { book, counts, NOW, request, villaDb } from "./helpers";

const D = "2026-12-12";
const status = async (db: Awaited<ReturnType<typeof villaDb>>, id: number) =>
  (await db.get<Booking>("select * from bookings where id = $1", [id]))!.status;
const firstPayment = async (db: Awaited<ReturnType<typeof villaDb>>, id: number) =>
  (await db.get<{ id: number }>("select id from payments where booking_id = $1 order by id limit 1", [id]))!.id;

describe("making a booking", () => {
  it("inserts a pending booking with snapshots and its first payment as submitted", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D, { guests: 45, name: "  Juana Sample ", mobile: "+63 917 000 0000", reference: "ab12 cd34 ef" });
    const row = (await db.get<Booking>("select * from bookings where id = $1", [a.id]))!;
    expect(row).toMatchObject({
      status: "pending", source: "online", customer_name: "Juana Sample", mobile: "09170000000", guests: 45,
      event_date: D, start_at: `${D} 08:00`, end_at: `${D} 14:00`, package_snapshot: "Function Room A", rooms_needed: 2,
      price_total: 10000, deposit_due: 5000, damage_deposit: 5000, email: null, occasion: null,
    });
    expect(await db.get("select kind, amount, method, reference, status from payments where booking_id = $1", [a.id]))
      .toEqual({ kind: "deposit", amount: 5000, method: "gcash", reference: "AB12CD34EF", status: "submitted" });
  });

  it("an overnight booking ends the next day", async () => {
    const db = await villaDb();
    const a = await book(db, "room", undefined, D, { guests: 3 });
    expect(await db.get("select start_at, end_at, price_total, hall_id from bookings where id = $1", [a.id]))
      .toEqual({ start_at: "2026-12-12 14:00", end_at: "2026-12-13 12:00", price_total: 2000, hall_id: null });
  });

  it("validates the guest's details on the server", async () => {
    const db = await villaDb();
    const bad: Record<string, unknown>[] = [
      { name: " " },
      { mobile: "12345" },
      { mobile: "0817000000" },
      { mobile: "+6381700000000" },
      { email: "not-an-email" },
      { guests: 41.5 },
      { date: "2026-02-30" },
      { reference: "" },
      { reference: "short" },
      { reference: "ABCDEFGH-12345!" },
      { reference: "A".repeat(21) },
      { agree: false },
      { idempotencyKey: "" },
      { packageId: 9999 },
      { slotId: 9999 },
    ];
    for (const over of bad) {
      await expect(book(db, "fra", "Day", D, over), JSON.stringify(over)).rejects.toBeInstanceOf(RuleError);
    }
    expect((await counts(db)).bookings).toBe(0);
    await expect(book(db, "fra", "Day", D, { mobile: "+639170000000", email: "guest@example.com" })).resolves.toMatchObject({ created: true });
  });

  it("rejects a slot that belongs to another package", async () => {
    const db = await villaDb();
    const req = await request(db, "fra", "Day", D);
    const other = await request(db, "corp", undefined, D);
    await expect(createBooking(db, { ...req, slotId: other.slotId }, NOW)).rejects.toBeInstanceOf(RuleError);
  });

  it("silently drops a submission that fills the honeypot", async () => {
    const db = await villaDb();
    const result = await createBooking(db, { ...(await request(db, "fra", "Day", D)), website: "http://spam.example" }, NOW);
    expect(result).toMatchObject({ created: false, dropped: true });
    expect((await counts(db)).bookings).toBe(0);
  });

  it("staff can take cash and save the booking as confirmed straight away", async () => {
    const db = await villaDb();
    const a = await book(db, "frb", "Night", D, { source: "staff", paymentMethod: "cash", reference: "", confirmNow: true, agree: false });
    expect(await status(db, a.id)).toBe("confirmed");
    expect(await db.get("select kind, method, reference, status from payments where booking_id = $1", [a.id]))
      .toEqual({ kind: "deposit", method: "cash", reference: null, status: "verified" });
    // Online requests cannot ask for cash or instant confirmation.
    await expect(book(db, "frb", "Day", D, { paymentMethod: "cash", reference: "" })).rejects.toBeInstanceOf(RuleError);
    const b = await book(db, "frb", "Day", D, { confirmNow: true });
    expect(await status(db, b.id)).toBe("pending");
  });
});

describe("idempotency", () => {
  it("the same idempotency key submitted twice creates one booking", async () => {
    const db = await villaDb();
    const req = await request(db, "fra", "Day", D);
    const first = await createBooking(db, req, NOW);
    const second = await createBooking(db, req, NOW);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    expect(second.code).toBe(first.code);
    expect(await counts(db)).toEqual({ bookings: 1, payments: 1 });
    // The repeat still gets a working link to the same booking.
    expect((await findBookingByToken(db, second.token!))!.id).toBe(first.id);
  });

  it("submitted at the same moment, the same key still creates one booking", async () => {
    const db = await villaDb();
    const req = await request(db, "fra", "Day", D);
    const results = await Promise.all([createBooking(db, req, NOW), createBooking(db, req, NOW)]);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await counts(db)).toEqual({ bookings: 1, payments: 1 });
  });
});

describe("the booking link", () => {
  it("stores only a hash; the right token finds the booking, a wrong token and the booking code do not", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    const token = a.token!;
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    const row = (await db.get<Booking>("select * from bookings where id = $1", [a.id]))!;
    expect(row.token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(row.token_hash).toBe(hashToken(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect((await findBookingByToken(db, token))!.id).toBe(a.id);
    expect(await findBookingByToken(db, a.code)).toBeUndefined();
    expect(await findBookingByToken(db, row.token_hash)).toBeUndefined();
    expect(await findBookingByToken(db, token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))).toBeUndefined();
    expect(await findBookingByToken(db, "")).toBeUndefined();
  });

  it("every booking gets a different token, and a new link replaces the old one", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    const b = await book(db, "frb", "Day", D);
    expect(a.token).not.toBe(b.token);
    const fresh = await renewToken(db, a.id);
    expect(fresh).not.toBe(a.token);
    expect(await findBookingByToken(db, a.token!)).toBeUndefined();
    expect((await findBookingByToken(db, fresh))!.id).toBe(a.id);
  });
});

describe("booking code", () => {
  it("is VW-YYMM-#### with a sequence that restarts each month (Manila time)", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", "2026-12-12");
    const b = await book(db, "fra", "Day", "2026-12-13");
    const c = await book(db, "fra", "Day", "2026-12-14");
    expect([a.code, b.code, c.code]).toEqual(["VW-2612-0001", "VW-2612-0002", "VW-2612-0003"]);
    // 31 Dec 2026, 11:30 PM in Manila is still December there.
    const d = await book(db, "fra", "Day", "2027-01-20", {}, new Date("2026-12-31T15:30:00Z"));
    expect(d.code).toBe("VW-2612-0004");
    // 1 Jan 2027, 12:30 AM in Manila (still 31 Dec in UTC): a new month, a new sequence.
    const e = await book(db, "fra", "Day", "2027-01-21", {}, new Date("2026-12-31T16:30:00Z"));
    const f = await book(db, "fra", "Day", "2027-01-22", {}, new Date("2027-01-05T02:00:00Z"));
    expect([e.code, f.code]).toEqual(["VW-2701-0001", "VW-2701-0002"]);
    // A cancelled booking keeps its code; the sequence does not reuse it.
    await cancelBooking(db, f.id, "Cancelled", NOW);
    const g = await book(db, "fra", "Day", "2027-01-22", {}, new Date("2027-01-05T03:00:00Z"));
    expect(g.code).toBe("VW-2701-0003");
  });
});

describe("4.5 status flow", () => {
  it("allows every row of the table", () => {
    expect(nextStatus("pending", "verify_first_payment")).toBe("confirmed");
    expect(nextStatus("pending", "reject_first_payment")).toBe("cancelled");
    expect(nextStatus("confirmed", "complete")).toBe("completed");
    expect(nextStatus("pending", "cancel")).toBe("cancelled");
    expect(nextStatus("confirmed", "cancel")).toBe("cancelled");
  });

  it("rejects every other change; completed and cancelled are final", () => {
    const actions = ["verify_first_payment", "reject_first_payment", "complete", "cancel"] as const;
    for (const from of ["completed", "cancelled"] as const) {
      for (const action of actions) expect(() => nextStatus(from, action)).toThrow(RuleError);
    }
    expect(() => nextStatus("pending", "complete")).toThrow(RuleError);
    expect(() => nextStatus("confirmed", "verify_first_payment")).toThrow(RuleError);
    expect(() => nextStatus("confirmed", "reject_first_payment")).toThrow(RuleError);
  });

  it("pending → confirmed when staff verify the first payment", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    await verifyPayment(db, await firstPayment(db, a.id), NOW);
    expect(await status(db, a.id)).toBe("confirmed");
  });

  it("pending → cancelled when staff reject the first payment, which frees the date", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    await rejectPayment(db, await firstPayment(db, a.id), NOW);
    expect(await status(db, a.id)).toBe("cancelled");
    await expect(book(db, "fra", "Day", D)).resolves.toMatchObject({ created: true });
  });

  it("confirmed → completed only once the event has started", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    await expect(completeBooking(db, a.id, new Date("2026-12-12T03:00:00Z"))).rejects.toBeInstanceOf(RuleError); // still pending
    await verifyPayment(db, await firstPayment(db, a.id), NOW);
    await expect(completeBooking(db, a.id, new Date("2026-12-11T23:59:00Z"))).rejects.toThrow(/started/i); // 7:59 AM Manila
    await completeBooking(db, a.id, new Date("2026-12-12T00:00:00Z")); // 8:00 AM Manila
    expect(await status(db, a.id)).toBe("completed");
    await expect(cancelBooking(db, a.id, "Too late", NOW)).rejects.toBeInstanceOf(RuleError);
    await expect(completeBooking(db, a.id, new Date("2026-12-13T00:00:00Z"))).rejects.toBeInstanceOf(RuleError);
  });

  it("pending and confirmed bookings can be cancelled with a reason; payments are kept", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    const b = await book(db, "frb", "Day", D);
    await verifyPayment(db, await firstPayment(db, b.id), NOW);
    await expect(cancelBooking(db, a.id, "  ", NOW)).rejects.toThrow(/reason/i);
    await cancelBooking(db, a.id, "Guest asked to cancel", NOW);
    await cancelBooking(db, b.id, "Guest asked to cancel", NOW);
    expect(await status(db, a.id)).toBe("cancelled");
    expect(await status(db, b.id)).toBe("cancelled");
    expect((await db.get<Booking>("select * from bookings where id = $1", [a.id]))!.cancel_reason).toBe("Guest asked to cancel");
    expect((await counts(db)).payments).toBe(2);
    await expect(cancelBooking(db, a.id, "Again", NOW)).rejects.toBeInstanceOf(RuleError);
    await expect(completeBooking(db, b.id, new Date("2026-12-13T00:00:00Z"))).rejects.toBeInstanceOf(RuleError);
  });
});
