import { describe, expect, it } from "vitest";
import { getDashboard, listBookings } from "@/lib/admin";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { verifyPayment } from "@/lib/payments";
import { createSessionToken, verifySessionToken } from "@/lib/session";
import { book, emptyDb, NOW, villaDb } from "./helpers";

describe("admin session cookie", () => {
  it("accepts its own signature for 7 days and nothing else", async () => {
    const t0 = Date.parse("2026-12-01T00:00:00Z");
    const token = await createSessionToken("secret-one", t0);
    expect(await verifySessionToken(token, "secret-one", t0 + 6.9 * 86400000)).toBe(true);
    expect(await verifySessionToken(token, "secret-one", t0 + 7 * 86400000 + 1)).toBe(false);
    expect(await verifySessionToken(token, "secret-two", t0)).toBe(false);
    const [expires, signature] = token.split(".");
    expect(await verifySessionToken(`${Number(expires) + 1}.${signature}`, "secret-one", t0)).toBe(false);
    for (const bad of [undefined, "", "abc", "1.zz", `${expires}.`, `${token}.x`]) expect(await verifySessionToken(bad, "secret-one", t0)).toBe(false);
  });
});

describe("login lockout", () => {
  it("five failed attempts from one IP locks login for 15 minutes", async () => {
    const db = await emptyDb();
    const t0 = 1_800_000_000_000;
    for (let i = 0; i < 4; i++) await recordFailure(db, "203.0.113.5", t0);
    expect(await lockedMinutes(db, "203.0.113.5", t0)).toBe(0);
    await recordFailure(db, "203.0.113.5", t0);
    expect(await lockedMinutes(db, "203.0.113.5", t0)).toBe(15);
    expect(await lockedMinutes(db, "203.0.113.9", t0)).toBe(0);
    expect(await lockedMinutes(db, "203.0.113.5", t0 + 15 * 60000)).toBe(0);
    await recordFailure(db, "203.0.113.5", t0 + 16 * 60000);
    expect(await lockedMinutes(db, "203.0.113.5", t0 + 16 * 60000)).toBe(0); // the count started again
    await clearFailures(db, "203.0.113.5");
    expect(await db.all("select ip from login_attempts")).toHaveLength(0);
  });
});

describe("admin lists", () => {
  it("lists soonest event first, with filters and search, and totals from verified payments", async () => {
    const db = await villaDb();
    const past = await book(db, "fra", "Day", "2026-11-20", { source: "staff", name: "Past Person" });
    const soon = await book(db, "frb", "Day", "2026-12-05", { name: "Soon Person", mobile: "09171112222" });
    const later = await book(db, "corp", undefined, "2026-12-20", { name: "Later Person" });
    await verifyPayment(db, (await db.get<{ id: number }>("select id from payments where booking_id = $1", [soon.id]))!.id, NOW);
    const all = await listBookings(db, {}, NOW);
    expect(all.map((b) => b.id)).toEqual([soon.id, later.id, past.id]);
    expect(all[0].money).toMatchObject({ paid: 3000, balance: 3000 });
    expect((await listBookings(db, { status: "confirmed" }, NOW)).map((b) => b.id)).toEqual([soon.id]);
    expect((await listBookings(db, { from: "2026-12-06", to: "2026-12-31" }, NOW)).map((b) => b.id)).toEqual([later.id]);
    expect((await listBookings(db, { q: "later" }, NOW)).map((b) => b.id)).toEqual([later.id]);
    expect((await listBookings(db, { q: past.code.toLowerCase() }, NOW)).map((b) => b.id)).toEqual([past.id]);
    expect((await listBookings(db, { q: "0917 111" }, NOW)).map((b) => b.id)).toEqual([soon.id]);
    const dash = await getDashboard(db, NOW);
    expect(dash.waiting).toHaveLength(2);
    expect(dash.verifiedThisMonth).toBe(3000);
    expect(dash.overdue.map((b) => b.id)).toEqual([past.id]);
  });

  it("an empty database gives an empty dashboard", async () => {
    const dash = await getDashboard(await emptyDb(), NOW);
    expect(dash).toMatchObject({ waiting: [], today: [], tomorrow: [], overdue: [], verifiedThisMonth: 0, damageHeld: 0, counts: { bookings: 0, packages: 0 } });
  });
});
