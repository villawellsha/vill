import { describe, expect, it } from "vitest";
import { checkSlot, dayAvailability, findConflict, monthAvailability } from "@/lib/availability";
import { createBlock } from "@/lib/blocks";
import { cancelBooking } from "@/lib/bookings";
import { RuleError, SlotTakenError, type Db } from "@/lib/db-core";
import { setSetting } from "@/lib/settings";
import { book, counts, NOW, pkg, slot, TODAY, villaDb } from "./helpers";

const D = "2026-12-12"; // a Saturday, 11 days ahead

async function free(db: Db, code: string, label: string | undefined, date: string, staff = false) {
  const result = await checkSlot(db, { pkg: await pkg(db, code), slot: await slot(db, code, label), date }, { today: TODAY, staff });
  return result.available;
}

describe("4.1 worked examples (preparation 120 minutes, 3 rooms)", () => {
  it("Function Room A Day is busy until 4:00 PM, so Function Room A Night on the same date is available", async () => {
    const db = await villaDb();
    await book(db, "fra", "Day", D);
    expect(await free(db, "fra", "Night", D)).toBe(true);
    await expect(book(db, "fra", "Night", D)).resolves.toMatchObject({ created: true });
  });

  it("Corporate Day Meeting is busy until 6:00 PM, so Function Room A Night is not available: same hall", async () => {
    const db = await villaDb();
    await book(db, "corp", undefined, D);
    expect(await free(db, "fra", "Night", D)).toBe(false);
    await expect(book(db, "fra", "Night", D)).rejects.toBeInstanceOf(SlotTakenError);
  });

  it("Function Room A Day (2 rooms) and Function Room B Day (1 room) are both available: different halls, 3 rooms", async () => {
    const db = await villaDb();
    await book(db, "fra", "Day", D);
    expect(await free(db, "frb", "Day", D)).toBe(true);
    await book(db, "frb", "Day", D);
    expect((await counts(db)).bookings).toBe(2);
  });

  it("with those two booked, an Overnight Room for that date is not available: all 3 rooms are busy until 4:00 PM", async () => {
    const db = await villaDb();
    await book(db, "fra", "Day", D);
    await book(db, "frb", "Day", D);
    expect(await free(db, "room", undefined, D)).toBe(false);
    await expect(book(db, "room", undefined, D)).rejects.toBeInstanceOf(SlotTakenError);
  });

  it("an Overnight Room for the 10th is busy until 2:00 PM on the 11th, so the 11th can use the same room", async () => {
    const db = await villaDb();
    await setSetting(db, "guest_rooms_total", "1"); // one room, so it must be the same room
    await book(db, "room", undefined, "2026-12-10");
    expect(await free(db, "room", undefined, "2026-12-11")).toBe(true);
    await book(db, "room", undefined, "2026-12-11");
    expect(await free(db, "room", undefined, "2026-12-10")).toBe(false);
  });

  it("windows that only touch do not overlap; one minute of overlap does", () => {
    const settings = { prepMinutes: 120, guestRoomsTotal: 3 };
    const existing = [{ id: 1, code: "VW-1", hall_id: 1, rooms_needed: 0, start_at: `${D} 08:00`, end_at: `${D} 14:00` }];
    expect(findConflict({ hallId: 1, rooms: 0, startAt: `${D} 16:00`, endAt: `${D} 22:00` }, existing, [], settings)).toBeNull();
    expect(findConflict({ hallId: 1, rooms: 0, startAt: `${D} 15:59`, endAt: `${D} 22:00` }, existing, [], settings)?.kind).toBe("hall");
    // The new booking's own preparation time counts too: it must be clear before the next one starts.
    expect(findConflict({ hallId: 1, rooms: 0, startAt: `${D} 00:00`, endAt: `${D} 06:01` }, existing, [], settings)?.kind).toBe("hall");
    expect(findConflict({ hallId: 1, rooms: 0, startAt: `${D} 00:00`, endAt: `${D} 06:00` }, existing, [], settings)).toBeNull();
  });
});

describe("double booking", () => {
  it("two bookings for the same hall, date and slot: the first succeeds, the second is rejected and changes nothing", async () => {
    const db = await villaDb();
    await book(db, "fra", "Day", D);
    const before = await counts(db);
    await expect(book(db, "fra", "Day", D)).rejects.toThrow(/just taken/i);
    expect(await counts(db)).toEqual(before);
    // The rejected attempt's GCash reference was rolled back with it and can be used again.
    await expect(book(db, "fra", "Night", D)).resolves.toMatchObject({ created: true });
  });

  it("two guests submitting at the same moment results in exactly one booking", async () => {
    const db = await villaDb();
    const results = await Promise.allSettled([book(db, "frb", "Night", D), book(db, "frb", "Night", D), book(db, "frb", "Night", D)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await counts(db)).toEqual({ bookings: 1, payments: 1 });
  });

  it("a different package in the same hall is also refused during the preparation time", async () => {
    const db = await villaDb();
    await book(db, "stay1", undefined, D); // Lounge Hall 8:00 AM–10:00 PM
    for (const [code, label] of [["fra", "Day"], ["fra", "Night"], ["corp", undefined], ["stay2", undefined]] as const) {
      expect(await free(db, code, label, D)).toBe(false);
    }
    expect(await free(db, "frb", "Day", D)).toBe(true); // the other hall
  });
});

describe("rooms", () => {
  it("bookings that fit within the room total succeed; the one that would exceed it is rejected", async () => {
    const db = await villaDb();
    await book(db, "room", undefined, D);
    await book(db, "room", undefined, D);
    await book(db, "room", undefined, D);
    await expect(book(db, "room", undefined, D)).rejects.toBeInstanceOf(SlotTakenError);
    expect((await counts(db)).bookings).toBe(3);
  });

  it("counts rooms across an overnight stay", async () => {
    const db = await villaDb();
    // Two rooms overnight from the 12th: busy until 2:00 PM on the 13th.
    await book(db, "room", undefined, D);
    await book(db, "room", undefined, D);
    // Function Room A Day on the 13th needs 2 rooms from 8:00 AM: 2 + 2 > 3.
    expect(await free(db, "fra", "Day", "2026-12-13")).toBe(false);
    await expect(book(db, "fra", "Day", "2026-12-13")).rejects.toBeInstanceOf(SlotTakenError);
    // Function Room B Day needs 1 room: 2 + 1 = 3 fits.
    await expect(book(db, "frb", "Day", "2026-12-13")).resolves.toMatchObject({ created: true });
    // Function Room A Night starts 4:00 PM, after the rooms are free again (and after B's are, at 4:00 PM).
    expect(await free(db, "fra", "Night", "2026-12-13")).toBe(true);
  });

  it("checks every moment of the window, not just its start", async () => {
    const db = await villaDb();
    await book(db, "fra", "Night", D); // 2 rooms from 4:00 PM
    // A day-use staycation with 2 rooms starts at 8:00 AM when rooms are free, but is still there at 4:00 PM.
    // (It is also the same hall, so use a hall-free check on rooms only.)
    const s = { prepMinutes: 120, guestRoomsTotal: 3 };
    const existing = [{ id: 1, code: "VW-1", hall_id: 1, rooms_needed: 2, start_at: `${D} 16:00`, end_at: `${D} 22:00` }];
    expect(findConflict({ hallId: null, rooms: 2, startAt: `${D} 08:00`, endAt: `${D} 22:00` }, existing, [], s)?.kind).toBe("rooms");
    expect(findConflict({ hallId: null, rooms: 1, startAt: `${D} 08:00`, endAt: `${D} 22:00` }, existing, [], s)).toBeNull();
  });

  it("a package that needs no rooms is not blocked when rooms are full", async () => {
    const db = await villaDb();
    for (let i = 0; i < 3; i++) await book(db, "room", undefined, D);
    await expect(book(db, "corp", undefined, "2026-12-13")).resolves.toMatchObject({ created: true });
  });
});

describe("cancelled bookings and blocks", () => {
  it("a cancelled booking frees its hall and rooms", async () => {
    const db = await villaDb();
    const a = await book(db, "fra", "Day", D);
    const b = await book(db, "frb", "Day", D);
    expect(await free(db, "fra", "Day", D)).toBe(false);
    expect(await free(db, "room", undefined, D)).toBe(false);
    await cancelBooking(db, a.id, "Guest changed plans", NOW);
    expect(await free(db, "fra", "Day", D)).toBe(true);
    expect(await free(db, "room", undefined, D)).toBe(true);
    await cancelBooking(db, b.id, "Guest changed plans", NOW);
    expect(await free(db, "frb", "Day", D)).toBe(true);
  });

  it("a hall block makes that hall unavailable and leaves the other hall alone", async () => {
    const db = await villaDb();
    const lounge = (await pkg(db, "fra")).hall_id;
    await createBlock(db, { hallId: lounge, startAt: `${D} 00:00`, endAt: `${D} 23:59`, reason: "Maintenance" }, NOW);
    expect(await free(db, "fra", "Day", D)).toBe(false);
    expect(await free(db, "corp", undefined, D)).toBe(false);
    expect(await free(db, "frb", "Day", D)).toBe(true);
    expect(await free(db, "room", undefined, D)).toBe(true);
    await expect(book(db, "fra", "Night", D)).rejects.toBeInstanceOf(SlotTakenError);
  });

  it("a whole-villa block makes every package unavailable, and only for the time it covers", async () => {
    const db = await villaDb();
    await createBlock(db, { hallId: null, startAt: `${D} 00:00`, endAt: `${D} 12:00`, reason: "Private use" }, NOW);
    expect(await free(db, "fra", "Day", D)).toBe(false);
    expect(await free(db, "frb", "Day", D)).toBe(false);
    expect(await free(db, "room", undefined, "2026-12-11")).toBe(false); // runs until 12:00 NN on the 12th, inside the block
    expect(await free(db, "fra", "Night", D)).toBe(true); // starts 4:00 PM, after the block
    expect(await free(db, "room", undefined, D)).toBe(true); // starts 2:00 PM
  });

  it("a block over an existing booking is rejected and names the booking", async () => {
    const db = await villaDb();
    const a = await book(db, "frb", "Day", D);
    const long = (await pkg(db, "frb")).hall_id;
    await expect(createBlock(db, { hallId: long, startAt: `${D} 10:00`, endAt: `${D} 11:00`, reason: "Repairs" }, NOW)).rejects.toThrow(a.code);
    await expect(createBlock(db, { hallId: null, startAt: `${D} 00:00`, endAt: `${D} 23:59`, reason: "Private use" }, NOW)).rejects.toBeInstanceOf(RuleError);
    // The other hall is free, and so is this hall once the booking is cancelled.
    await expect(createBlock(db, { hallId: (await pkg(db, "fra")).hall_id, startAt: `${D} 10:00`, endAt: `${D} 11:00`, reason: "Repairs" }, NOW)).resolves.toBeGreaterThan(0);
    await cancelBooking(db, a.id, "Cancelled", NOW);
    await expect(createBlock(db, { hallId: long, startAt: `${D} 10:00`, endAt: `${D} 11:00`, reason: "Repairs" }, NOW)).resolves.toBeGreaterThan(0);
  });

  it("a block must end after it starts and have a reason", async () => {
    const db = await villaDb();
    await expect(createBlock(db, { hallId: null, startAt: `${D} 10:00`, endAt: `${D} 10:00`, reason: "x" }, NOW)).rejects.toBeInstanceOf(RuleError);
    await expect(createBlock(db, { hallId: null, startAt: `${D} 10:00`, endAt: `${D} 12:00`, reason: " " }, NOW)).rejects.toBeInstanceOf(RuleError);
  });
});

describe("dates", () => {
  it("today and earlier are rejected online but allowed for staff", async () => {
    const db = await villaDb();
    expect(await free(db, "fra", "Day", TODAY)).toBe(false);
    expect(await free(db, "fra", "Day", "2026-11-30")).toBe(false);
    expect(await free(db, "fra", "Day", "2026-12-02")).toBe(true); // tomorrow
    await expect(book(db, "fra", "Night", TODAY)).rejects.toThrow(/tomorrow/i);
    expect(await free(db, "fra", "Day", TODAY, true)).toBe(true);
    await expect(book(db, "fra", "Night", TODAY, { source: "staff" })).resolves.toMatchObject({ created: true });
    await expect(book(db, "fra", "Day", "2026-11-20", { source: "staff", paymentMethod: "cash", reference: "" })).resolves.toMatchObject({ created: true });
  });

  it("dates beyond the limit are rejected", async () => {
    const db = await villaDb();
    expect(await free(db, "fra", "Day", "2027-12-01")).toBe(true); // exactly 365 days ahead
    expect(await free(db, "fra", "Day", "2027-12-02")).toBe(false);
    await expect(book(db, "fra", "Day", "2027-12-02")).rejects.toBeInstanceOf(RuleError);
    await expect(book(db, "fra", "Day", "2027-12-02", { source: "staff" })).rejects.toBeInstanceOf(RuleError);
    await setSetting(db, "max_days_ahead", "30");
    expect(await free(db, "fra", "Day", "2026-12-31")).toBe(true);
    expect(await free(db, "fra", "Day", "2027-01-01")).toBe(false);
  });

  it("an inactive package or slot is not available", async () => {
    const db = await villaDb();
    await db.run("update package_slots set active = 0 where label = 'Night'");
    expect(await free(db, "fra", "Night", D)).toBe(false);
    await expect(book(db, "fra", "Night", D)).rejects.toBeInstanceOf(RuleError);
    await db.run("update packages set active = 0 where code = 'frb'");
    await expect(book(db, "frb", "Day", D)).rejects.toBeInstanceOf(RuleError);
  });
});

describe("calendar states", () => {
  it("shows a date as open, some packages taken, or fully booked", async () => {
    const db = await villaDb();
    const state = async (date: string) => (await monthAvailability(db, "2026-12", { today: TODAY })).get(date)!.state;
    expect(await state(D)).toBe("open");
    expect(await state(TODAY)).toBe("closed"); // online bookings open from tomorrow
    await book(db, "stay1", undefined, D); // takes the Lounge Hall all day
    expect(await state(D)).toBe("some");
    await book(db, "frb", "Day", D);
    await book(db, "frb", "Night", D);
    await book(db, "room", undefined, D); // rooms: stay1 1 + frb 1 + room 1 = 3
    expect(await state(D)).toBe("full");
    expect(await state("2026-12-14")).toBe("open");
  });

  it("lists each package's slots for a day as available or taken", async () => {
    const db = await villaDb();
    await book(db, "fra", "Day", D);
    const day = await dayAvailability(db, D, { today: TODAY });
    const fra = day.packages.find((p) => p.pkg.code === "fra")!;
    expect(fra.slots.map((s) => [s.slot.label, s.available])).toEqual([["Day", false], ["Night", true]]);
    expect(day.packages.find((p) => p.pkg.code === "corp")!.slots[0].available).toBe(false);
    expect(day.packages.find((p) => p.pkg.code === "frb")!.slots.every((s) => s.available)).toBe(true);
  });

  it("with a package filter, the state is about that package only", async () => {
    const db = await villaDb();
    await book(db, "fra", "Day", D);
    const fra = await pkg(db, "fra");
    const frb = await pkg(db, "frb");
    expect((await monthAvailability(db, "2026-12", { today: TODAY, packageId: fra.id })).get(D)!.state).toBe("some");
    expect((await monthAvailability(db, "2026-12", { today: TODAY, packageId: frb.id })).get(D)!.state).toBe("open");
    await book(db, "fra", "Night", D);
    expect((await monthAvailability(db, "2026-12", { today: TODAY, packageId: fra.id })).get(D)!.state).toBe("full");
  });

  it("an empty database has no packages and every date is closed", async () => {
    const { emptyDb } = await import("./helpers");
    const db = await emptyDb();
    const month = await monthAvailability(db, "2026-12", { today: TODAY });
    expect(month.get(D)!.state).toBe("closed");
    expect(month.get(D)!.packages).toEqual([]);
  });
});
