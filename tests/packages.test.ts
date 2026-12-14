import { describe, expect, it } from "vitest";
import { RuleError } from "@/lib/db-core";
import { removePackage, removeSlot, savePackage, saveSettings, saveSlot, type PackageInput } from "@/lib/packages";
import { getSettings } from "@/lib/settings";
import type { Booking, Package } from "@/lib/types";
import { book, emptyDb, pkg, slot, villaDb } from "./helpers";

const input = (over: Partial<PackageInput> = {}): PackageInput => ({
  code: "garden", name: "Garden Party", group: "celebrate", summary: "", inclusions: ["One", "Two"], hallId: null, roomsNeeded: 0,
  pricing: "flat", price: 8000, baseGuests: null, extraGuestFee: null, minGuests: 10, maxGuests: 30, damageDeposit: 2000, active: true, sortOrder: 9, ...over,
});

describe("packages in the admin", () => {
  it("editing a package's price does not change any existing booking", async () => {
    const db = await villaDb();
    const a = await book(db, "corp", undefined, "2026-12-12", { guests: 20 });
    const before = await db.get<Booking>("select * from bookings where id = $1", [a.id]);
    const corp = await pkg(db, "corp");
    await savePackage(db, corp.id, input({ code: "corp", name: "Corporate Day", pricing: "per_guest", price: 900, minGuests: 20, maxGuests: 50, hallId: corp.hall_id, damageDeposit: 9000 }));
    expect(await db.get("select * from bookings where id = $1", [a.id])).toEqual(before);
    expect(before).toMatchObject({ price_total: 14400, deposit_due: 7200, package_snapshot: "Corporate Day Meeting" });
    const b = await book(db, "corp", undefined, "2026-12-14", { guests: 20 });
    expect((await db.get<Booking>("select * from bookings where id = $1", [b.id]))!.price_total).toBe(18000);
    expect((await pkg(db, "corp")).code).toBe("corp");
  });

  it("creates a package in an empty database and validates it", async () => {
    const db = await emptyDb();
    const id = await savePackage(db, null, input());
    expect(await db.get<Package>("select * from packages where id = $1", [id])).toMatchObject({ code: "garden", price: 8000, inclusions: '["One","Two"]', active: 1 });
    await expect(savePackage(db, null, input())).rejects.toThrow(/already used/);
    await expect(savePackage(db, null, input({ code: "x y" }))).rejects.toBeInstanceOf(RuleError);
    await expect(savePackage(db, null, input({ code: "other", minGuests: 31 }))).rejects.toBeInstanceOf(RuleError);
    await expect(savePackage(db, null, input({ code: "other", pricing: "base_plus_extra" }))).rejects.toBeInstanceOf(RuleError);
    await expect(savePackage(db, null, input({ code: "other", price: 10.5 }))).rejects.toBeInstanceOf(RuleError);
    await expect(savePackage(db, null, input({ code: "other", hallId: 99 }))).rejects.toBeInstanceOf(RuleError);
    const slotId = await saveSlot(db, id, null, { label: "Day", start: "08:00", end: "14:00", endsNextDay: false, active: true });
    await expect(saveSlot(db, id, null, { label: "Bad", start: "14:00", end: "08:00", endsNextDay: false, active: true })).rejects.toBeInstanceOf(RuleError);
    await expect(saveSlot(db, id, null, { label: "Night", start: "14:00", end: "08:00", endsNextDay: true, active: true })).resolves.toBeGreaterThan(0);
    expect(await removeSlot(db, slotId)).toBe("deleted");
    expect(await removePackage(db, id)).toBe("deleted");
    expect(await db.all("select id from packages")).toHaveLength(0);
  });

  it("a package or slot that a booking uses is switched off, never deleted", async () => {
    const db = await villaDb();
    await book(db, "fra", "Day", "2026-12-12");
    const fra = await pkg(db, "fra");
    expect(await removeSlot(db, (await slot(db, "fra", "Day")).id)).toBe("deactivated");
    expect(await removeSlot(db, (await slot(db, "fra", "Night")).id)).toBe("deleted");
    expect(await removePackage(db, fra.id)).toBe("deactivated");
    expect(await pkg(db, "fra")).toMatchObject({ active: 0 });
    expect(await db.all("select id from bookings")).toHaveLength(1);
  });

  it("saves and validates settings", async () => {
    const db = await emptyDb();
    await saveSettings(db, { gcashNumber: "0917 123 4567", gcashName: "Villa W.", depositPercent: 30, fullPaymentDays: 3, prepMinutes: 90, guestRoomsTotal: 4, maxDaysAhead: 180 });
    expect(await getSettings(db)).toEqual({ gcashNumber: "0917 123 4567", gcashName: "Villa W.", depositPercent: 30, fullPaymentDays: 3, prepMinutes: 90, guestRoomsTotal: 4, maxDaysAhead: 180 });
    await expect(saveSettings(db, { gcashNumber: "", gcashName: "x", depositPercent: 30, fullPaymentDays: 3, prepMinutes: 90, guestRoomsTotal: 4, maxDaysAhead: 180 })).rejects.toBeInstanceOf(RuleError);
    await expect(saveSettings(db, { gcashNumber: "0917", gcashName: "x", depositPercent: 0, fullPaymentDays: 3, prepMinutes: 90, guestRoomsTotal: 4, maxDaysAhead: 180 })).rejects.toBeInstanceOf(RuleError);
    await expect(saveSettings(db, { gcashNumber: "0917", gcashName: "x", depositPercent: 50, fullPaymentDays: 3, prepMinutes: 1.5, guestRoomsTotal: 4, maxDaysAhead: 180 })).rejects.toBeInstanceOf(RuleError);
  });
});
