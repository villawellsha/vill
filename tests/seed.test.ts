import { beforeAll, describe, expect, it } from "vitest";

beforeAll(async () => {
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
    expect(await listPackages()).toHaveLength(5);
    expect(await listBlackouts()).toHaveLength(2);
    expect(await listInquiries()).toHaveLength(6);
    const reviews = await listReviews();
    expect(reviews).toHaveLength(5);
    expect(reviews.every((r) => r.is_placeholder)).toBe(true);
    expect(await getContent("faqs")).toHaveLength(5);
    expect(await getContent("gallery")).toHaveLength(12);
    const s = await getSettings();
    expect(s.deposit_percent).toBe(50);
    expect(s.buffer_hours).toBe(2);
    expect(s.weekend_days.sort()).toEqual([0, 5, 6]);
    const stay = (await listPackages()).find((p) => p.slug === "overnight-stay")!;
    expect([stay.base_rate, stay.weekend_rate, stay.included_pax, stay.max_pax, stay.extra_pax_fee]).toEqual([
      10000, 12000, 15, 25, 300,
    ]);
  });
});
