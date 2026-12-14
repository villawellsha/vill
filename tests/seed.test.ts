import { beforeAll, describe, expect, it } from "vitest";

beforeAll(() => {
  process.env.DATABASE_PATH = ":memory:";
});

describe("first boot", () => {
  it("creates the schema and seeds the non-booking data", async () => {
    const { listPackages } = await import("@/lib/repo/packages");
    const { listBlackouts } = await import("@/lib/repo/blackouts");
    const { listInquiries } = await import("@/lib/repo/inquiries");
    const { listReviews } = await import("@/lib/repo/reviews");
    const { getContent } = await import("@/lib/repo/content");
    const { getSettings } = await import("@/lib/repo/settings");
    expect(listPackages()).toHaveLength(5);
    expect(listBlackouts()).toHaveLength(2);
    expect(listInquiries()).toHaveLength(6);
    const reviews = listReviews();
    expect(reviews).toHaveLength(5);
    expect(reviews.every((r) => r.is_placeholder)).toBe(true);
    expect(getContent("faqs")).toHaveLength(5);
    expect(getContent("gallery")).toHaveLength(12);
    const s = getSettings();
    expect(s.deposit_percent).toBe(50);
    expect(s.buffer_hours).toBe(2);
    expect(s.weekend_days.sort()).toEqual([0, 5, 6]);
    const stay = listPackages().find((p) => p.slug === "overnight-stay")!;
    expect([stay.base_rate, stay.weekend_rate, stay.included_pax, stay.max_pax, stay.extra_pax_fee]).toEqual([
      10000, 12000, 15, 25, 300,
    ]);
  });
});
