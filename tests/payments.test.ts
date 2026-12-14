import { describe, expect, it } from "vitest";
import { RuleError, type Db } from "@/lib/db-core";
import { bookingMoney, isOverdue, recordPayment, rejectPayment, submitGuestPayment, verifyPayment } from "@/lib/payments";
import type { Booking, Payment } from "@/lib/types";
import { book, NOW, villaDb } from "./helpers";

const D = "2026-12-12";
const payments = (db: Db, id: number) => db.all<Payment>("select * from payments where booking_id = $1 order by id", [id]);
const booking = async (db: Db, id: number) => (await db.get<Booking>("select * from bookings where id = $1", [id]))!;
const money = async (db: Db, id: number) => bookingMoney(await booking(db, id), await payments(db, id));

describe("GCash references", () => {
  it("a reference is 8 to 20 letters or digits", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    for (const bad of ["", "1234567", "123456789012345678901", "1234-5678-90", "REF_123456"]) {
      await expect(submitGuestPayment(db, a.id, "balance", bad, NOW), bad).rejects.toBeInstanceOf(RuleError);
    }
    await expect(submitGuestPayment(db, a.id, "balance", "12345678", NOW)).resolves.toBeGreaterThan(0);
  });

  it("the same reference cannot be used on two payments", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D, { reference: "GCASH0001234" });
    await expect(book(db, "frb", "Day", D, { reference: "GCASH0001234" })).rejects.toThrow(/already been used/i);
    await expect(book(db, "frb", "Day", D, { reference: "gcash 0001234" })).rejects.toThrow(/already been used/i);
    await expect(submitGuestPayment(db, a.id, "balance", "GCASH0001234", NOW)).rejects.toThrow(/already been used/i);
    await expect(recordPayment(db, a.id, { kind: "balance", amount: 100, method: "gcash", reference: "GCASH0001234", note: "" }, NOW)).rejects.toThrow(/already been used/i);
    expect(await db.all("select id from bookings")).toHaveLength(1);
    // Still refused after the first payment is verified.
    await verifyPayment(db, (await payments(db, a.id))[0].id, NOW);
    await expect(book(db, "frb", "Day", D, { reference: "GCASH0001234" })).rejects.toThrow(/already been used/i);
  });

  it("a reference can be used again after the earlier payment was rejected", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D, { reference: "GCASH0001234" });
    await rejectPayment(db, (await payments(db, a.id))[0].id, NOW);
    await expect(book(db, "fra", "Day", D, { reference: "GCASH0001234" })).resolves.toMatchObject({ created: true });
  });
});

describe("paid and balance", () => {
  it("only verified payments count", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D); // ₱10,000, deposit ₱5,000
    expect(await money(db, a.id)).toMatchObject({ paid: 0, balance: 10000, awaitingPrice: 5000, balanceToSubmit: 5000 });
    await verifyPayment(db, (await payments(db, a.id))[0].id, NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 5000, balance: 5000, awaitingPrice: 0, balanceToSubmit: 5000 });
    const balanceId = await submitGuestPayment(db, a.id, "balance", "BALANCE00001", NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 5000, balance: 5000, awaitingPrice: 5000, balanceToSubmit: 0 });
    await rejectPayment(db, balanceId, NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 5000, balance: 5000, awaitingPrice: 0, balanceToSubmit: 5000 });
    expect((await booking(db, a.id)).status).toBe("confirmed"); // rejecting a later payment does not cancel
    await verifyPayment(db, await submitGuestPayment(db, a.id, "balance", "BALANCE00002", NOW), NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 10000, balance: 0 });
  });

  it("refunds subtract and credits add", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    await verifyPayment(db, (await payments(db, a.id))[0].id, NOW);
    await recordPayment(db, a.id, { kind: "refund", amount: 2000, method: "gcash", reference: "REFUND000001", note: "Partial refund" }, NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 3000, balance: 7000 });
    await recordPayment(db, a.id, { kind: "credit", amount: 1500, method: "cash", reference: "", note: "Rebooking credit" }, NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 4500, balance: 5500 });
  });

  it("damage-deposit entries never count toward the price", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    await verifyPayment(db, (await payments(db, a.id))[0].id, NOW);
    expect(await money(db, a.id)).toMatchObject({ damageHeld: 0, damageDue: 5000, damageToSubmit: 5000 });
    const id = await submitGuestPayment(db, a.id, "damage_deposit", "DAMAGE000001", NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 5000, balance: 5000, damageHeld: 0, damageDue: 5000, damageToSubmit: 0 });
    await verifyPayment(db, id, NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 5000, balance: 5000, damageHeld: 5000, damageDue: 0 });
    await recordPayment(db, a.id, { kind: "damage_refund", amount: 4000, method: "cash", reference: "", note: "Kept ₱1,000 for a broken chair" }, NOW);
    expect(await money(db, a.id)).toMatchObject({ paid: 5000, balance: 5000, damageHeld: 1000, damageReturned: 4000, damageDue: 0 });
  });

  it("the guest's payment is for the exact amount still due, and is refused when nothing is due", async () => {
    const db = await villaDb();
    const a = await book(db, "corp", undefined, D, { guests: 20 }); // ₱14,400, deposit ₱7,200
    const id = await submitGuestPayment(db, a.id, "balance", "BALANCE00001", NOW);
    expect((await payments(db, a.id)).find((p) => p.id === id)).toMatchObject({ kind: "balance", amount: 7200, method: "gcash", status: "submitted" });
    await expect(submitGuestPayment(db, a.id, "balance", "BALANCE00002", NOW)).rejects.toBeInstanceOf(RuleError);
    const dmg = await submitGuestPayment(db, a.id, "damage_deposit", "DAMAGE000001", NOW);
    expect((await payments(db, a.id)).find((p) => p.id === dmg)).toMatchObject({ kind: "damage_deposit", amount: 5000 });
    await expect(submitGuestPayment(db, a.id, "damage_deposit", "DAMAGE000002", NOW)).rejects.toBeInstanceOf(RuleError);
  });

  it("guests cannot pay toward a cancelled booking", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    await rejectPayment(db, (await payments(db, a.id))[0].id, NOW);
    await expect(submitGuestPayment(db, a.id, "balance", "BALANCE00001", NOW)).rejects.toBeInstanceOf(RuleError);
  });
});

describe("verifying and rejecting", () => {
  it("a verified payment cannot be changed; neither can a rejected one", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    const id = (await payments(db, a.id))[0].id;
    await verifyPayment(db, id, NOW);
    expect((await payments(db, a.id))[0]).toMatchObject({ status: "verified", verified_at: NOW.toISOString() });
    await expect(rejectPayment(db, id, NOW)).rejects.toBeInstanceOf(RuleError);
    await expect(verifyPayment(db, id, NOW)).rejects.toBeInstanceOf(RuleError);
    const b = await book(db, "frb", "Day", D);
    const bid = (await payments(db, b.id))[0].id;
    await rejectPayment(db, bid, NOW);
    await expect(verifyPayment(db, bid, NOW)).rejects.toBeInstanceOf(RuleError);
  });

  it("staff-recorded payments are verified at once and validated", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    await verifyPayment(db, (await payments(db, a.id))[0].id, NOW);
    await recordPayment(db, a.id, { kind: "balance", amount: 5000, method: "cash", reference: "", note: "Paid at the gate" }, NOW);
    expect((await payments(db, a.id))[1]).toMatchObject({ kind: "balance", method: "cash", status: "verified", reference: null });
    await expect(recordPayment(db, a.id, { kind: "balance", amount: 0, method: "cash", reference: "", note: "" }, NOW)).rejects.toBeInstanceOf(RuleError);
    await expect(recordPayment(db, a.id, { kind: "balance", amount: 10.5, method: "cash", reference: "", note: "" }, NOW)).rejects.toBeInstanceOf(RuleError);
    await expect(recordPayment(db, a.id, { kind: "balance", amount: 100, method: "gcash", reference: "", note: "" }, NOW)).rejects.toBeInstanceOf(RuleError);
    await expect(recordPayment(db, 9999, { kind: "balance", amount: 100, method: "cash", reference: "", note: "" }, NOW)).rejects.toBeInstanceOf(RuleError);
  });

  it("a cash first payment recorded by staff confirms a pending booking", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D, { source: "staff" });
    await recordPayment(db, a.id, { kind: "deposit", amount: 5000, method: "cash", reference: "", note: "" }, NOW);
    expect((await booking(db, a.id)).status).toBe("confirmed");
  });
});

describe("overdue", () => {
  it("is overdue when 24 hours before the start has passed and the balance or damage deposit is unpaid", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D); // starts 12 Dec 8:00 AM Manila; due 11 Dec 8:00 AM = 00:00 UTC
    await verifyPayment(db, (await payments(db, a.id))[0].id, NOW);
    const before = new Date("2026-12-10T23:59:00Z");
    const after = new Date("2026-12-11T00:01:00Z");
    expect(isOverdue(await booking(db, a.id), await money(db, a.id), before)).toBe(false);
    expect(isOverdue(await booking(db, a.id), await money(db, a.id), after)).toBe(true);
    expect((await money(db, a.id)).dueAt).toBe("2026-12-11 08:00");
    await recordPayment(db, a.id, { kind: "balance", amount: 5000, method: "cash", reference: "", note: "" }, NOW);
    expect(isOverdue(await booking(db, a.id), await money(db, a.id), after)).toBe(true); // damage deposit still unpaid
    await recordPayment(db, a.id, { kind: "damage_deposit", amount: 5000, method: "cash", reference: "", note: "" }, NOW);
    expect(isOverdue(await booking(db, a.id), await money(db, a.id), after)).toBe(false);
  });

  it("cancelled and completed bookings are never overdue", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    const after = new Date("2026-12-11T00:01:00Z");
    expect(isOverdue(await booking(db, a.id), await money(db, a.id), after)).toBe(true);
    await rejectPayment(db, (await payments(db, a.id))[0].id, NOW);
    expect(isOverdue(await booking(db, a.id), await money(db, a.id), after)).toBe(false);
  });
});
