import { describe, expect, it } from "vitest";
import {
  bookingsConflict,
  checkAvailability,
  deriveWindow,
  findHolder,
  intervalsOverlap,
  type AvailabilityContext,
} from "@/lib/availability";
import type { BookingStatus } from "@/lib/types";

const stayPkg = { kind: "stay" as const, start_time: "14:00", end_time: "12:00", end_day_offset: 1, max_pax: 25 };
const dayPkg = { kind: "event" as const, start_time: "08:00", end_time: "17:00", end_day_offset: 0, max_pax: 80 };
const eveningPkg = { kind: "event" as const, start_time: "18:00", end_time: "23:00", end_day_offset: 0, max_pax: 80 };
const eventAt = (start: string, end = "20:00") => ({
  kind: "event" as const, start_time: start, end_time: end, end_day_offset: 0, max_pax: 80,
});

const NOW = "2027-01-01T09:00";
function ctx(partial: Partial<AvailabilityContext> = {}): AvailabilityContext {
  return { bookings: [], blackouts: [], bufferHours: 2, now: NOW, ...partial };
}
function booking(id: number, start_at: string, end_at: string, status: BookingStatus = "confirmed") {
  return { id, code: `VW-2701-000${id}`, start_at, end_at, status };
}

describe("deriveWindow", () => {
  it("event: date + start_time to date + end_time, one unit", async () => {
    expect(deriveWindow(dayPkg, { date: "2027-01-16" })).toEqual({
      start_at: "2027-01-16T08:00", end_at: "2027-01-16T17:00", units: 1,
    });
  });
  it("event that ends after midnight uses end_day_offset", async () => {
    const late = { ...eveningPkg, end_time: "01:00", end_day_offset: 1 };
    expect(deriveWindow(late, { date: "2027-01-31" })).toEqual({
      start_at: "2027-01-31T18:00", end_at: "2027-02-01T01:00", units: 1,
    });
  });
  it("stay: check-in date + check-in time to check-out date + check-out time, units = nights", async () => {
    expect(deriveWindow(stayPkg, { checkIn: "2027-01-14", checkOut: "2027-01-17" })).toEqual({
      start_at: "2027-01-14T14:00", end_at: "2027-01-17T12:00", units: 3,
    });
  });
  it("stay must be at least one night", async () => {
    expect(() => deriveWindow(stayPkg, { checkIn: "2027-01-14", checkOut: "2027-01-14" })).toThrow();
    expect(() => deriveWindow(stayPkg, { checkIn: "2027-01-14", checkOut: "2027-01-13" })).toThrow();
  });
});

describe("overlap with turnover buffer", () => {
  const stay = deriveWindow(stayPkg, { checkIn: "2027-01-15", checkOut: "2027-01-16" }); // out 12:00 on the 16th

  it("two bookings on the same hours conflict", async () => {
    const a = deriveWindow(dayPkg, { date: "2027-01-16" });
    expect(bookingsConflict(a, a, 2)).toBe(true);
  });
  it("check-out 12:00 then event 14:00 the same day is allowed", async () => {
    const event = deriveWindow(eventAt("14:00"), { date: "2027-01-16" });
    expect(bookingsConflict(stay, event, 2)).toBe(false);
    expect(bookingsConflict(event, stay, 2)).toBe(false);
  });
  it("check-out 12:00 then event 13:00 the same day is rejected", async () => {
    const event = deriveWindow(eventAt("13:00"), { date: "2027-01-16" });
    expect(bookingsConflict(stay, event, 2)).toBe(true);
    expect(bookingsConflict(event, stay, 2)).toBe(true);
  });
  it("the buffer applies in both directions (event before a check-in)", async () => {
    const morning = deriveWindow(eventAt("08:00", "12:00"), { date: "2027-01-15" }); // ends 12:00, check-in 14:00
    expect(bookingsConflict(morning, stay, 2)).toBe(false);
    const lunch = deriveWindow(eventAt("08:00", "13:00"), { date: "2027-01-15" }); // ends 13:00
    expect(bookingsConflict(lunch, stay, 2)).toBe(true);
  });
  it("the buffer length comes from settings", async () => {
    const event = deriveWindow(eventAt("13:00"), { date: "2027-01-16" });
    expect(bookingsConflict(stay, event, 1)).toBe(false);
    expect(bookingsConflict(stay, event, 0)).toBe(false);
    const at14 = deriveWindow(eventAt("14:00"), { date: "2027-01-16" });
    expect(bookingsConflict(stay, at14, 3)).toBe(true);
  });
  it("a day event and an evening event on the same date need the buffer between them", async () => {
    const day = deriveWindow(dayPkg, { date: "2027-01-16" }); // ends 17:00
    const evening = deriveWindow(eveningPkg, { date: "2027-01-16" }); // starts 18:00
    expect(bookingsConflict(day, evening, 2)).toBe(true);
    expect(bookingsConflict(day, evening, 1)).toBe(false);
  });
});

describe("one venue: blocking bookings never overlap", () => {
  const taken = booking(1, "2027-01-16T08:00", "2027-01-16T17:00");

  it("a second booking of ANY kind in the same window is refused and names the holder", async () => {
    const stay = deriveWindow(stayPkg, { checkIn: "2027-01-15", checkOut: "2027-01-17" });
    const res = checkAvailability(stayPkg, stay, 10, ctx({ bookings: [taken] }));
    expect(res.ok).toBe(false);
    expect(res).toEqual({ ok: false, reason: "booking", holder: { type: "booking", booking: taken } });
  });
  it.each(["confirmed", "ongoing", "completed"] as const)("%s blocks", (status) => {
    const w = deriveWindow(dayPkg, { date: "2027-01-16" });
    expect(findHolder(w, ctx({ bookings: [{ ...taken, status }] }))).not.toBeNull();
  });
  it.each(["pending", "declined", "cancelled"] as const)("%s never blocks", (status) => {
    const w = deriveWindow(dayPkg, { date: "2027-01-16" });
    expect(findHolder(w, ctx({ bookings: [{ ...taken, status }] }))).toBeNull();
  });
  it("accepting bookings one at a time can never produce an overlapping pair", async () => {
    // Try to book every package shape on every day of a fortnight, in a fixed
    // pseudo-random order, accepting whatever the engine allows.
    const shapes = [dayPkg, eveningPkg, eventAt("08:00", "23:00"), eventAt("08:00", "12:00")];
    const accepted: ReturnType<typeof booking>[] = [];
    let id = 0;
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 400; i++) {
      const date = `2027-02-${String(1 + rand(14)).padStart(2, "0")}`;
      const useStay = rand(3) === 0;
      const w = useStay
        ? deriveWindow(stayPkg, { checkIn: date, checkOut: `2027-02-${String(Number(date.slice(8)) + 1 + rand(2)).padStart(2, "0")}` })
        : deriveWindow(shapes[rand(shapes.length)], { date });
      const res = checkAvailability({ max_pax: 100 }, w, 10, ctx({ bookings: accepted }));
      if (res.ok) accepted.push(booking(++id, w.start_at, w.end_at));
    }
    expect(accepted.length).toBeGreaterThan(5);
    for (const a of accepted) {
      for (const b of accepted) {
        if (a === b) continue;
        expect(bookingsConflict(a, b, 2)).toBe(false);
        expect(intervalsOverlap(a, b)).toBe(false);
      }
    }
  });
});

describe("blackouts", () => {
  const blackout = { id: 9, start_at: "2027-01-20T08:00", end_at: "2027-01-20T17:00", reason: "Maintenance", source: "maintenance" as const };

  it("blocks a window that overlaps it and names the blackout", async () => {
    const w = deriveWindow(dayPkg, { date: "2027-01-20" });
    const res = checkAvailability(dayPkg, w, 10, ctx({ blackouts: [blackout] }));
    expect(res.ok).toBe(false);
    expect(res).toEqual({ ok: false, reason: "blackout", holder: { type: "blackout", blackout } });
  });
  it("blocks exactly its own interval: no buffer is added", async () => {
    // Evening event starts 18:00, one hour after the blackout ends. A booking
    // ending 17:00 would block it (2h buffer); a blackout does not.
    const evening = deriveWindow(eveningPkg, { date: "2027-01-20" });
    expect(checkAvailability(eveningPkg, evening, 10, ctx({ blackouts: [blackout] })).ok).toBe(true);
    // Touching end-to-start is not an overlap either.
    const after = deriveWindow(eventAt("17:00", "22:00"), { date: "2027-01-20" });
    expect(checkAvailability(dayPkg, after, 10, ctx({ blackouts: [blackout] })).ok).toBe(true);
  });
  it("a stay that spans a blackout is blocked", async () => {
    const stay = deriveWindow(stayPkg, { checkIn: "2027-01-19", checkOut: "2027-01-21" });
    expect(checkAvailability(stayPkg, stay, 10, ctx({ blackouts: [blackout] })).ok).toBe(false);
  });
});

describe("guest count and past dates", () => {
  const w = deriveWindow(stayPkg, { checkIn: "2027-01-14", checkOut: "2027-01-15" });
  it("guest count may equal max_pax but not exceed it", async () => {
    expect(checkAvailability(stayPkg, w, 25, ctx()).ok).toBe(true);
    const res = checkAvailability(stayPkg, w, 26, ctx());
    expect(res).toEqual({ ok: false, reason: "too_many_guests" });
  });
  it("the start must be in the future", async () => {
    expect(checkAvailability(stayPkg, w, 5, ctx({ now: "2027-01-14T13:59" })).ok).toBe(true);
    expect(checkAvailability(stayPkg, w, 5, ctx({ now: "2027-01-14T14:00" }))).toEqual({ ok: false, reason: "past" });
  });
});
