import { describe, expect, it } from "vitest";
import { quote, rateForDate } from "@/lib/pricing";

const stay = { kind: "stay" as const, included_pax: 15, extra_pax_fee: 300, base_rate: 10000, weekend_rate: 12000 };
const event = { kind: "event" as const, included_pax: 50, extra_pax_fee: 150, base_rate: 15000, weekend_rate: 18000 };
const opts = { weekendDays: [5, 6, 0], depositPercent: 50 };

// 2027-01-14 is a Thursday.
describe("weekend pricing", () => {
  it("uses weekend_rate on Fri, Sat and Sun and base_rate otherwise", async () => {
    expect(rateForDate(event, "2027-01-11", [5, 6, 0])).toBe(15000); // Mon
    expect(rateForDate(event, "2027-01-14", [5, 6, 0])).toBe(15000); // Thu
    expect(rateForDate(event, "2027-01-15", [5, 6, 0])).toBe(18000); // Fri
    expect(rateForDate(event, "2027-01-16", [5, 6, 0])).toBe(18000); // Sat
    expect(rateForDate(event, "2027-01-17", [5, 6, 0])).toBe(18000); // Sun
  });
  it("weekend days come from settings", async () => {
    expect(rateForDate(event, "2027-01-15", [6, 0])).toBe(15000); // Fri no longer a weekend
    expect(rateForDate(event, "2027-01-11", [1])).toBe(18000);
  });
});

describe("event price", () => {
  it("is the rate of the event date", async () => {
    expect(quote(event, "2027-01-13", 1, 50, opts)).toMatchObject({ subtotal: 15000, extra_pax_total: 0, total: 15000, deposit_due: 7500 });
    expect(quote(event, "2027-01-16", 1, 50, opts).subtotal).toBe(18000);
  });
  it("charges extra guests once", async () => {
    expect(quote(event, "2027-01-16", 1, 60, opts)).toMatchObject({ subtotal: 18000, extra_pax_total: 1500, total: 19500, deposit_due: 9750 });
  });
});

describe("stay price", () => {
  it("Thu check-in to Sun check-out, 15 guests = 10,000 + 12,000 + 12,000 = 34,000; deposit 17,000", async () => {
    const q = quote(stay, "2027-01-14", 3, 15, opts);
    expect(q.days.map((d) => d.rate)).toEqual([10000, 12000, 12000]);
    expect(q).toMatchObject({ units: 3, subtotal: 34000, extra_pax_total: 0, total: 34000, deposit_due: 17000 });
  });
  it("the same stay with 18 guests adds 3 x 300 x 3 nights = 2,700 -> 36,700", async () => {
    const q = quote(stay, "2027-01-14", 3, 18, opts);
    expect(q).toMatchObject({ subtotal: 34000, extra_pax_total: 2700, total: 36700, deposit_due: 18350 });
  });
  it("prices each NIGHT's date, not the check-out date", async () => {
    // Sun night only: check-in Sun, check-out Mon -> weekend rate once.
    expect(quote(stay, "2027-01-17", 1, 10, opts).subtotal).toBe(12000);
    // Thu night only -> base rate even though check-out is a Friday.
    expect(quote(stay, "2027-01-14", 1, 10, opts).subtotal).toBe(10000);
  });
  it("fewer guests than included never gives a discount", async () => {
    expect(quote(stay, "2027-01-14", 1, 2, opts).extra_pax_total).toBe(0);
  });
});

describe("deposit", () => {
  it("is total x deposit %, rounded to the whole peso", async () => {
    expect(quote(stay, "2027-01-14", 1, 15, { ...opts, depositPercent: 33 }).deposit_due).toBe(3300);
    const odd = { ...stay, base_rate: 9999 };
    expect(quote(odd, "2027-01-14", 1, 15, opts).deposit_due).toBe(5000); // 4999.5 rounds up
    expect(quote(stay, "2027-01-14", 1, 15, { ...opts, depositPercent: 0 }).deposit_due).toBe(0);
    expect(quote(stay, "2027-01-14", 1, 15, { ...opts, depositPercent: 100 }).deposit_due).toBe(10000);
  });
});
