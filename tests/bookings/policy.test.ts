import { describe, expect, it } from "vitest";
import { policyLines, readTiers, refundPercent, sortTiers, tiersToText } from "@/lib/bookings/policy";

/** Rule 47: how a cancellation policy is printed and typed. The figures are made up for the test. */
const TIERS = [
  { min_days: 0, refund_percent: 0 },
  { min_days: 14, refund_percent: 100 },
  { min_days: 7, refund_percent: 50 },
];

describe("cancellation policy text (rule 47)", () => {
  it("prints one plain sentence per tier, most days first", () => {
    expect(policyLines(TIERS)).toEqual([
      "14 days or more before move-in: all of the holding fee is returned",
      "From 7 to 13 days before move-in: 50% of the holding fee is returned",
      "Fewer than 7 days before move-in: none of the holding fee is returned",
    ]);
    expect(policyLines([{ min_days: 0, refund_percent: 100 }])).toEqual(["At any time before move-in: all of the holding fee is returned"]);
    expect(policyLines([{ min_days: 2, refund_percent: 80 }, { min_days: 1, refund_percent: 20 }, { min_days: 0, refund_percent: 0 }])).toEqual([
      "2 days or more before move-in: 80% of the holding fee is returned",
      "1 day before move-in: 20% of the holding fee is returned",
      "Fewer than 1 day before move-in: none of the holding fee is returned",
    ]);
  });

  it("shows the same percent the database applies: the tier with the most days not above the days left", () => {
    expect([30, 14, 13, 7, 6, 0, -2].map((days) => refundPercent(TIERS, days))).toEqual([100, 100, 50, 50, 0, 0, 0]);
    expect(refundPercent([{ min_days: 5, refund_percent: 100 }], 3)).toBe(0);
  });

  it("reads the admin's lines and writes them back the same way", () => {
    expect(readTiers("14 100\n7 50\n0 0")).toEqual(sortTiers(TIERS));
    expect(readTiers(" 0 days: 0%\n7 days = 50 %\n14, 100\n\n")).toEqual(sortTiers(TIERS));
    expect(tiersToText(TIERS)).toBe("14 100\n7 50\n0 0");
    expect(readTiers(tiersToText(TIERS))).toEqual(sortTiers(TIERS));
  });

  it("says what is wrong with lines it cannot use", () => {
    expect(readTiers("")).toBe("Enter at least one line.");
    expect(readTiers("seven 50")).toMatch(/is not readable/);
    expect(readTiers("7 50")).toMatch(/Add a line for 0 days/);
    expect(readTiers("0 101")).toMatch(/0 to 100/);
    expect(readTiers("400 50\n0 0")).toMatch(/0 to 365/);
    expect(readTiers("0 10\n0 20")).toMatch(/Two lines are for 0 days/);
    expect(readTiers(Array.from({ length: 11 }, (_, index) => `${index} 10`).join("\n"))).toMatch(/ten lines or fewer/);
  });
});
