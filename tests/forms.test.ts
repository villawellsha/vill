import { describe, expect, it } from "vitest";
import { MIN_FILL_MS, formAgeMs, issueFormToken, passedTimeCheck } from "@/lib/form-token";
import { inquirySchema } from "@/lib/validation";

describe("minimum time-to-submit", () => {
  const t0 = 1_800_000_000_000;
  const token = issueFormToken(t0);
  it("rejects a submit faster than 3 seconds and accepts one at 3 seconds", async () => {
    expect(MIN_FILL_MS).toBe(3000);
    expect(passedTimeCheck(token, t0 + 2999)).toBe(false);
    expect(passedTimeCheck(token, t0 + 3000)).toBe(true);
  });
  it("rejects a missing, forged, future-dated or day-old token", async () => {
    expect(passedTimeCheck(undefined, t0 + 5000)).toBe(false);
    expect(passedTimeCheck("", t0 + 5000)).toBe(false);
    const [ts, sig] = token.split(".");
    expect(passedTimeCheck(`${Number(ts) - 60_000}.${sig}`, t0 + 5000)).toBe(false); // client back-dates it
    expect(passedTimeCheck(`${ts}.AAAA`, t0 + 5000)).toBe(false);
    expect(formAgeMs(token, t0 - 1)).toBeNull();
    expect(passedTimeCheck(token, t0 + 25 * 3600_000)).toBe(false);
  });
});

describe("inquiry validation", () => {
  const base = { name: "Ana Cruz", mobile: "09184232041", message: "Hello" };
  it("normalises the mobile number and empties optional fields to null", async () => {
    const r = inquirySchema.parse({ ...base, type: "message", email: "", occasion: "", preferred_date: "", pax: "" });
    expect(r).toMatchObject({ mobile: "+639184232041", email: null, occasion: null, preferred_date: null, pax: null, budget: null });
  });
  it("accepts the quote fields", async () => {
    const r = inquirySchema.parse({ ...base, type: "quote", occasion: "wedding", preferred_date: "2027-03-06", pax: "120", budget: "₱30,000 – ₱50,000" });
    expect(r).toMatchObject({ occasion: "wedding", preferred_date: "2027-03-06", pax: 120, budget: "₱30,000 – ₱50,000" });
  });
  it("rejects a bad mobile, a bad date, an unknown type and an oversized message", async () => {
    expect(inquirySchema.safeParse({ ...base, type: "message", mobile: "1234" }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...base, type: "quote", preferred_date: "2027-02-30" }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...base, type: "spam" }).success).toBe(false);
    expect(inquirySchema.safeParse({ ...base, type: "message", message: "x".repeat(2001) }).success).toBe(false);
  });
});
