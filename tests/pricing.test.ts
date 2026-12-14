import { describe, expect, it } from "vitest";
import { RuleError } from "@/lib/errors";
import { depositFor, priceFor, quote } from "@/lib/pricing";
import { SEED_PACKAGES } from "@/lib/seed";
import type { Package } from "@/lib/types";
import { book, pkg, villaDb } from "./helpers";

const TODAY = "2026-12-01";
const FAR = "2026-12-20";
const TERMS = { depositPercent: 50, fullPaymentDays: 2 };

function seedPackage(code: string): Pick<Package, "name" | "pricing" | "price" | "base_guests" | "extra_guest_fee" | "min_guests" | "max_guests"> {
  const p = SEED_PACKAGES.find((x) => x.code === code)!;
  return { name: p.name, pricing: p.pricing, price: p.price, base_guests: p.baseGuests ?? null, extra_guest_fee: p.extraGuestFee ?? null, min_guests: p.min, max_guests: p.max };
}

describe("4.2 worked examples", () => {
  const cases: [string, number, number, number][] = [
    ["fra", 45, 10000, 5000],
    ["corp", 20, 14400, 7200],
    ["stay2", 15, 6000, 3000],
    ["room", 2, 1500, 750],
    ["room", 3, 2000, 1000],
    ["room", 4, 2500, 1250],
    ["frb", 25, 6000, 3000],
    ["stay1", 10, 4000, 2000],
  ];
  it.each(cases)("%s for %i guests is ₱%i with a ₱%i deposit", (code, guests, total, deposit) => {
    const q = quote(seedPackage(code), guests, TERMS, FAR, TODAY);
    expect(q.total).toBe(total);
    expect(q.depositDue).toBe(deposit);
    expect(q.fullPayment).toBe(false);
  });

  it("Function Room B booked for the day after tomorrow is paid in full: ₱6,000", () => {
    const q = quote(seedPackage("frb"), 25, TERMS, "2026-12-03", TODAY);
    expect(q).toMatchObject({ total: 6000, depositDue: 6000, fullPayment: true });
    expect(quote(seedPackage("frb"), 25, TERMS, "2026-12-02", TODAY).depositDue).toBe(6000);
    expect(quote(seedPackage("frb"), 25, TERMS, "2026-12-04", TODAY).depositDue).toBe(3000);
  });

  it("the deposit is rounded up to a whole peso", () => {
    expect(depositFor(1501, TERMS, FAR, TODAY).due).toBe(751);
    expect(depositFor(999, { depositPercent: 30, fullPaymentDays: 2 }, FAR, TODAY).due).toBe(300);
    expect(depositFor(1000, { depositPercent: 100, fullPaymentDays: 2 }, FAR, TODAY)).toEqual({ due: 1000, full: true });
  });

  it("base plus extra is never less than the base price", () => {
    expect(priceFor({ ...seedPackage("room"), min_guests: 1 }, 1)).toBe(1500);
  });

  it("guest counts outside the limits are rejected", () => {
    expect(() => priceFor(seedPackage("fra"), 39)).toThrow(RuleError);
    expect(() => priceFor(seedPackage("fra"), 51)).toThrow(RuleError);
    expect(() => priceFor(seedPackage("room"), 5)).toThrow(RuleError);
    expect(() => priceFor(seedPackage("room"), 1)).toThrow(RuleError);
    expect(() => priceFor(seedPackage("corp"), 20.5)).toThrow(RuleError);
    expect(priceFor(seedPackage("fra"), 40)).toBe(10000);
    expect(priceFor(seedPackage("fra"), 50)).toBe(10000);
  });
});

describe("prices in bookings", () => {
  it("stores the worked-example totals and deposits", async () => {
    const db = await villaDb();
    const a = await book(db, "corp", undefined, "2026-12-12", { guests: 20 });
    const row = await db.get("select price_total, deposit_due, damage_deposit from bookings where id = $1", [a.id]);
    expect(row).toEqual({ price_total: 14400, deposit_due: 7200, damage_deposit: 5000 });
    expect(await db.get("select kind, amount, status from payments where booking_id = $1", [a.id])).toEqual({ kind: "deposit", amount: 7200, status: "submitted" });
  });

  it("rejects a guest count outside the package's limits and creates nothing", async () => {
    const db = await villaDb();
    await expect(book(db, "corp", undefined, "2026-12-12", { guests: 19 })).rejects.toBeInstanceOf(RuleError);
    await expect(book(db, "corp", undefined, "2026-12-12", { guests: 51 })).rejects.toBeInstanceOf(RuleError);
    expect(await db.all("select id from bookings")).toHaveLength(0);
  });

  it("computes totals from database prices even when the request claims different ones", async () => {
    const db = await villaDb();
    const claimed = { price_total: 1, priceTotal: 1, total: 1, deposit_due: 1, depositDue: 1, price: 1, damage_deposit: 0, amount: 1, status: "confirmed" };
    const a = await book(db, "corp", undefined, "2026-12-12", { guests: 30, ...(claimed as object) });
    const row = await db.get("select price_total, deposit_due, damage_deposit, status from bookings where id = $1", [a.id]);
    expect(row).toEqual({ price_total: 21600, deposit_due: 10800, damage_deposit: 5000, status: "pending" });
    expect((await db.get<{ amount: number }>("select amount from payments where booking_id = $1", [a.id]))!.amount).toBe(10800);
  });

  it("a booking within 2 days of its date requires full payment", async () => {
    const db = await villaDb();
    const soon = await book(db, "frb", "Day", "2026-12-03");
    expect(await db.get("select price_total, deposit_due from bookings where id = $1", [soon.id])).toEqual({ price_total: 6000, deposit_due: 6000 });
    expect(await db.get("select kind, amount from payments where booking_id = $1", [soon.id])).toEqual({ kind: "full", amount: 6000 });
    const later = await book(db, "frb", "Day", "2026-12-04");
    expect(await db.get("select kind, amount from payments where booking_id = $1", [later.id])).toEqual({ kind: "deposit", amount: 3000 });
  });

  it("snapshots: changing a package's name and price afterwards leaves the booking unchanged", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", "2026-12-12");
    const before = await db.get("select * from bookings where id = $1", [a.id]);
    await db.run("update packages set name = 'Grand Hall', price = 99999, damage_deposit = 1, rooms_needed = 0 where code = 'fra'");
    await db.run("update package_slots set label = 'Morning', start_time = '09:00' where package_id = $1 and label = 'Day'", [(await pkg(db, "fra")).id]);
    const after = await db.get<Record<string, unknown>>("select * from bookings where id = $1", [a.id]);
    expect(after).toEqual(before);
    expect(after).toMatchObject({ package_snapshot: "Function Room A", slot_snapshot: "Day, 8:00 AM–2:00 PM", price_total: 10000, deposit_due: 5000, damage_deposit: 5000, rooms_needed: 2, start_at: "2026-12-12 08:00" });
    // A new booking uses the new price.
    const b = await book(db, "fra", "Night", "2026-12-14");
    expect((await db.get<{ price_total: number }>("select price_total from bookings where id = $1", [b.id]))!.price_total).toBe(99999);
  });
});
