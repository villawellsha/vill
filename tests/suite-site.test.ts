import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayAvailability } from "@/lib/availability";
import { createBlock } from "@/lib/blocks";
import { createBooking } from "@/lib/bookings";
import type { Db } from "@/lib/db-core";
import { createEnquiry, getEnquiry, listEnquiries, updateEnquiry } from "@/lib/enquiries";
import { savePackage, saveSlot } from "@/lib/packages";
import { book, NOW, pkg, request, slot, villaDb } from "./helpers";
import { signedRequest, stubFetch, suiteEnv } from "./suite-helpers";

// SPEC-07 section 6.1, book side (section 8 test 5 and the enquiry acceptance item).
// The routes are called exactly as Next calls them, with requests signed as the website signs them.

let db: Db;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ getDb: async () => db }));

beforeEach(async () => {
  suiteEnv();
  stubFetch();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); // 10:00 AM, Tue 1 Dec 2026, Manila
  db = await villaDb();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const packagesRoute = async () => (await import("@/app/api/suite/packages/route")).GET;
const availabilityRoute = async () => (await import("@/app/api/suite/availability/route")).GET;
const enquiriesRoute = async () => (await import("@/app/api/suite/enquiries/route")).POST;

async function get(route: (r: Request) => Promise<Response>, path: string, caller: "site" | "shop" | "kpi" = "site") {
  const response = await route(await signedRequest(caller, "GET", path));
  return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
}

describe("GET /api/suite/packages", () => {
  it("returns the active packages in display order, in the contract's exact shape", async () => {
    const { status, body, cache } = await get(await packagesRoute(), "/api/suite/packages");
    expect(status).toBe(200);
    expect(cache).toBe("no-store");
    expect(Object.keys(body)).toEqual(["packages"]);
    expect(body.packages.map((p: { code: string }) => p.code)).toEqual(["fra", "frb", "corp", "stay2", "stay1", "room"]);
    expect(body.packages[0]).toEqual({
      code: "fra",
      name: "Function Room A",
      group: "celebrate",
      summary: "The Lounge / Living Hall for 40 to 50 guests, for a day or a night slot.",
      inclusions: [
        "Exclusive use of the Lounge / Living Hall for your time slot",
        "2 guest rooms reserved for your group",
        "For 40 to 50 guests",
        "Shared use of the pool, kitchen and courtyard",
      ],
      min_guests: 40,
      max_guests: 50,
      price_text: "₱10,000",
      slots: [
        { label: "Day", start: "08:00", end: "14:00", ends_next_day: false },
        { label: "Night", start: "16:00", end: "22:00", ends_next_day: false },
      ],
      book_url: "https://book.test/book?package=fra",
    });
    const byCode = Object.fromEntries(body.packages.map((p: { code: string }) => [p.code, p]));
    expect(byCode.corp.price_text).toBe("₱720 per guest");
    expect(byCode.room.price_text).toBe("₱1,500 for 2 guests");
    expect(byCode.room.slots).toEqual([{ label: "Overnight", start: "14:00", end: "12:00", ends_next_day: true }]);
    expect(byCode.stay1.group).toBe("stay");
  });

  it("leaves out a package that is switched off, and a time slot that is switched off", async () => {
    await db.run("update packages set active = 0 where code = 'frb'");
    const night = await slot(db, "fra", "Night");
    await saveSlot(db, night.package_id, night.id, { label: "Night", start: "16:00", end: "22:00", endsNextDay: false, active: false });
    const { body } = await get(await packagesRoute(), "/api/suite/packages");
    expect(body.packages.map((p: { code: string }) => p.code)).toEqual(["fra", "corp", "stay2", "stay1", "room"]);
    expect(body.packages[0].slots).toEqual([{ label: "Day", start: "08:00", end: "14:00", ends_next_day: false }]);
  });

  it("shows a price changed in the admin at once (the owner of prices is the booking system)", async () => {
    const fra = await pkg(db, "fra");
    await savePackage(db, fra.id, {
      code: "fra", name: fra.name, group: "celebrate", summary: fra.summary, inclusions: [], hallId: fra.hall_id, roomsNeeded: 2, pricing: "flat",
      price: 12500, baseGuests: null, extraGuestFee: null, minGuests: 40, maxGuests: 50, damageDeposit: 5000, active: true, sortOrder: 1,
    });
    const { body } = await get(await packagesRoute(), "/api/suite/packages");
    expect(body.packages[0].price_text).toBe("₱12,500");
  });

  it("answers only the website: no signature, a wrong secret or another app gets 401 and nothing else", async () => {
    const route = await packagesRoute();
    const unsigned = await route(new Request("https://book.test/api/suite/packages"));
    expect(unsigned.status).toBe(401);
    expect(await unsigned.json()).toEqual({ error: "unauthorized" });
    const wrong = await route(await signedRequest("site", "GET", "/api/suite/packages", "", "another-secret-0123456789-abcdefghijkl"));
    expect(wrong.status).toBe(401);
    expect((await get(route, "/api/suite/packages", "shop")).status).toBe(401);
    // Signed for another path: the signature covers the path.
    const moved = await signedRequest("site", "GET", "/api/suite/availability?date=2026-12-12");
    expect((await route(new Request("https://book.test/api/suite/packages", { headers: moved.headers }))).status).toBe(401);
  });
});

describe("GET /api/suite/availability", () => {
  const ask = async (date: string) => get(await availabilityRoute(), `/api/suite/availability?date=${date}`);

  it("says the same as the booking system's own availability rules, package by package", async () => {
    // Function Room A takes the Lounge for both its slots; the Corporate day and both staycations use the same hall.
    await book(db, "fra", "Day", "2026-12-12");
    await book(db, "fra", "Night", "2026-12-12");
    const { status, body } = await ask("2026-12-12");
    expect(status).toBe(200);
    expect(body.date).toBe("2026-12-12");
    const own = await dayAvailability(db, "2026-12-12", { today: "2026-12-01" });
    expect(body.packages.map((p: { code: string; available: boolean }) => [p.code, p.available])).toEqual(own.packages.map((p) => [p.pkg.code, p.anyFree]));
    // Worked by hand: the Lounge is taken all day, so every package that needs it is taken. The Long Hall is
    // free, and each Function Room A booking holds 2 of the 3 guest rooms at any one time, so the third room
    // is free for Function Room B (1 room) and for the Overnight Room.
    expect(Object.fromEntries(body.packages.map((p: { code: string; available: boolean }) => [p.code, p.available]))).toEqual({
      fra: false, frb: true, corp: false, stay2: false, stay1: false, room: true,
    });
  });

  it("a free day: every package available, each with its link to book that date", async () => {
    const { body } = await ask("2026-12-12");
    expect(body.packages).toHaveLength(6);
    expect(body.packages[0]).toEqual({ code: "fra", name: "Function Room A", available: true, book_url: "https://book.test/book?package=fra&date=2026-12-12" });
    expect(body.packages.every((p: { available: boolean }) => p.available)).toBe(true);
  });

  it("one slot of two taken leaves the package available; a blocked hall does not", async () => {
    await book(db, "frb", "Day", "2026-12-12");
    let answer = (await ask("2026-12-12")).body.packages;
    expect(answer.find((p: { code: string }) => p.code === "frb").available).toBe(true); // the Night slot is free
    const long = (await pkg(db, "frb")).hall_id;
    await createBlock(db, { hallId: long, startAt: "2026-12-13 00:00", endAt: "2026-12-13 23:59", reason: "Maintenance" }, NOW);
    answer = (await ask("2026-12-13")).body.packages;
    expect(answer.find((p: { code: string }) => p.code === "frb").available).toBe(false);
    expect(answer.find((p: { code: string }) => p.code === "fra").available).toBe(true);
  });

  it("today, a past date and a date too far ahead are all unavailable (online bookings open from tomorrow)", async () => {
    for (const date of ["2026-12-01", "2026-11-20", "2028-01-15"]) {
      const { status, body } = await ask(date);
      expect(status, date).toBe(200);
      expect(body.packages).toHaveLength(6);
      expect(body.packages.every((p: { available: boolean }) => p.available === false), date).toBe(true);
    }
    expect((await ask("2026-12-02")).body.packages.every((p: { available: boolean }) => p.available)).toBe(true);
  });

  it("a switched-off package is not listed", async () => {
    await db.run("update packages set active = 0 where code = 'corp'");
    expect((await ask("2026-12-12")).body.packages.map((p: { code: string }) => p.code)).toEqual(["fra", "frb", "stay2", "stay1", "room"]);
  });

  it("a missing or impossible date is a bad request; an unsigned request gets 401", async () => {
    const route = await availabilityRoute();
    for (const path of ["/api/suite/availability", "/api/suite/availability?date=2026-02-30", "/api/suite/availability?date=tomorrow"]) {
      const response = await route(await signedRequest("site", "GET", path));
      expect(response.status, path).toBe(400);
      expect(await response.json()).toEqual({ error: "bad_request" });
    }
    expect((await route(new Request("https://book.test/api/suite/availability?date=2026-12-12"))).status).toBe(401);
    expect((await get(route, "/api/suite/availability?date=2026-12-12", "kpi")).status).toBe(401);
  });
});

describe("POST /api/suite/enquiries and the Enquiries page", () => {
  const good = { name: "Juana Sample", mobile: "0917 123 4567", occasion: "Birthday", preferred_date: "2026-12-19", guests: 40, message: "Is the hall free in the evening?" };
  const post = async (body: unknown, caller: "site" | "shop" = "site") => {
    const response = await (await enquiriesRoute())(await signedRequest(caller, "POST", "/api/suite/enquiries", JSON.stringify(body)));
    return { status: response.status, body: await response.json() };
  };

  it("an enquiry signed by the website is stored and appears in the list as new", async () => {
    expect(await post(good)).toEqual({ status: 201, body: { ok: true } });
    const list = await listEnquiries(db);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Juana Sample", mobile: "0917 123 4567", occasion: "Birthday", preferred_date: "2026-12-19", guests: 40,
      message: "Is the hall free in the evening?", status: "new", notes: null, booking_id: null, created_at: NOW.toISOString() });
  });

  it("the date and the guest count may be null", async () => {
    expect((await post({ ...good, preferred_date: null, guests: null })).status).toBe(201);
    expect((await listEnquiries(db))[0]).toMatchObject({ preferred_date: null, guests: null });
  });

  it("takes the enquiry exactly as the website sends it: no occasion chosen, mobile without spaces, no date, no guest count", async () => {
    expect(await post({ name: "Juana Sample", mobile: "09171234567", occasion: "", preferred_date: null, guests: null, message: "Do you have parking?" })).toEqual({ status: 201, body: { ok: true } });
    expect((await listEnquiries(db))[0]).toMatchObject({ mobile: "09171234567", occasion: "", preferred_date: null, guests: null, status: "new" });
  });

  it("an enquiry that cannot be used is answered 422 with a plain reason, and nothing is stored", async () => {
    const bad: unknown[] = [
      { ...good, name: "" },
      { ...good, mobile: "" },
      { ...good, preferred_date: "next Saturday" },
      { ...good, guests: 2.5 },
      { ...good, guests: -4 },
      { ...good, message: "x".repeat(5001) },
      "not an object",
      null,
    ];
    for (const body of bad) {
      const answer = await post(body);
      expect(answer.status, JSON.stringify(body).slice(0, 60)).toBe(422);
      expect(answer.body.error).toBe("rejected");
      expect(typeof answer.body.reason).toBe("string");
      // The reason never repeats what the visitor typed.
      expect(answer.body.reason).not.toMatch(/Juana|0917/);
    }
    expect(await listEnquiries(db)).toHaveLength(0);
  });

  it("the same enquiry sent twice in a row is stored once", async () => {
    expect((await post(good)).status).toBe(201);
    expect((await post(good)).status).toBe(201);
    expect(await listEnquiries(db)).toHaveLength(1);
  });

  it("only the website may send one", async () => {
    const route = await enquiriesRoute();
    const unsigned = await route(new Request("https://book.test/api/suite/enquiries", { method: "POST", body: JSON.stringify(good) }));
    expect(unsigned.status).toBe(401);
    expect((await post(good, "shop")).status).toBe(401);
    // A changed body no longer matches its signature.
    const signed = await signedRequest("site", "POST", "/api/suite/enquiries", JSON.stringify(good));
    const tampered = await route(new Request("https://book.test/api/suite/enquiries", { method: "POST", headers: signed.headers, body: JSON.stringify({ ...good, guests: 400 }) }));
    expect(tampered.status).toBe(401);
    expect(await listEnquiries(db)).toHaveLength(0);
  });

  it("staff set the status and notes; the list can be filtered by status", async () => {
    const a = await createEnquiry(db, good, NOW);
    const b = await createEnquiry(db, { ...good, name: "Pedro Demo", mobile: "09181112222" }, NOW);
    await updateEnquiry(db, a.id, { status: "replied", notes: "Called back, sending the rates.", handledBy: "Liza B." }, NOW);
    expect(await getEnquiry(db, a.id)).toMatchObject({ status: "replied", notes: "Called back, sending the rates.", handled_by: "Liza B." });
    expect((await listEnquiries(db, { status: "new" })).map((e) => e.id)).toEqual([b.id]);
    expect((await listEnquiries(db, { status: "replied" })).map((e) => e.id)).toEqual([a.id]);
    await expect(updateEnquiry(db, a.id, { status: "lost" as never, notes: "" }, NOW)).rejects.toThrow("Choose a status");
    await expect(updateEnquiry(db, 999, { status: "closed", notes: "" }, NOW)).rejects.toThrow("not found");
  });

  it("starting a booking from an enquiry links the two and marks the enquiry booked, in one transaction", async () => {
    const enquiry = await createEnquiry(db, good, NOW);
    const made = await createBooking(db, { ...(await request(db, "fra", "Night", "2026-12-19", { source: "staff", paymentMethod: "cash", name: good.name })), enquiryId: enquiry.id }, NOW);
    expect(await getEnquiry(db, enquiry.id)).toMatchObject({ status: "booked", booking_id: made.id });
    // A booking that fails leaves the enquiry as it was.
    const second = await createEnquiry(db, { ...good, name: "Maria Example", mobile: "09190001111" }, NOW);
    await expect(createBooking(db, { ...(await request(db, "fra", "Night", "2026-12-19", { source: "staff", paymentMethod: "cash" })), enquiryId: second.id }, NOW)).rejects.toThrow("just taken");
    expect(await getEnquiry(db, second.id)).toMatchObject({ status: "new", booking_id: null });
    // An enquiry that does not exist stops the booking.
    await expect(createBooking(db, { ...(await request(db, "frb", "Day", "2026-12-20", { source: "staff", paymentMethod: "cash" })), enquiryId: 999 }, NOW)).rejects.toThrow("enquiry");
    expect(await db.all("select id from bookings")).toHaveLength(1);
  });
});
