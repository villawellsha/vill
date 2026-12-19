import { describe, expect, it } from "vitest";
import { formatManilaDateTime, manilaDate } from "@/lib/dates";

describe("Manila time", () => {
  it("today is the Manila date, not the UTC date", () => {
    expect(manilaDate(new Date("2026-12-19T15:59:59Z"))).toBe("2026-12-19");
    expect(manilaDate(new Date("2026-12-19T16:00:00Z"))).toBe("2026-12-20");
    expect(manilaDate(new Date("2026-12-31T16:30:00Z"))).toBe("2027-01-01");
  });

  it("shows a stored UTC time in Manila time", () => {
    const text = formatManilaDateTime("2026-12-19T11:05:00Z");
    expect(text).toContain("Dec 19, 2026");
    expect(text).toMatch(/7:05/);
  });
});
