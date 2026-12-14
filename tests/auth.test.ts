import { beforeAll, describe, expect, it } from "vitest";
import { SESSION_TTL_SECONDS, checkPassword, createSessionToken, verifySessionToken } from "@/lib/auth";
import { normalizeMobile, mobileSchema, guestDetailsSchema } from "@/lib/validation";

beforeAll(async () => {
  process.env.ADMIN_PASSWORD = "correct horse";
  process.env.SESSION_SECRET = "test-secret";
});

describe("admin session", () => {
  it("accepts only the right password", async () => {
    expect(checkPassword("correct horse")).toBe(true);
    expect(checkPassword("correct hors")).toBe(false);
    expect(checkPassword("")).toBe(false);
  });
  it("verifies a fresh token and rejects tampered, expired or missing ones", async () => {
    const now = 1_800_000_000_000;
    const token = createSessionToken(now);
    expect(verifySessionToken(token, now)).toBe(true);
    expect(verifySessionToken(token, now + SESSION_TTL_SECONDS * 1000 + 1000)).toBe(false);
    const [exp, mac] = token.split(".");
    expect(verifySessionToken(`${Number(exp) + 9999}.${mac}`, now)).toBe(false);
    expect(verifySessionToken(`${exp}.${mac.slice(0, -2)}xx`, now)).toBe(false);
    expect(verifySessionToken(undefined, now)).toBe(false);
    expect(verifySessionToken("garbage", now)).toBe(false);
  });
  it("a token signed with another secret is rejected", async () => {
    const token = createSessionToken();
    process.env.SESSION_SECRET = "other";
    expect(verifySessionToken(token)).toBe(false);
    process.env.SESSION_SECRET = "test-secret";
  });
});

describe("PH mobile numbers", () => {
  it("09184232041 and +639184232041 both store as +639184232041", async () => {
    expect(normalizeMobile("09184232041")).toBe("+639184232041");
    expect(normalizeMobile("+639184232041")).toBe("+639184232041");
    expect(mobileSchema.parse("0918 423 2041")).toBe("+639184232041");
  });
  it("1234 and other shapes fail", async () => {
    for (const bad of ["1234", "9184232041", "639184232041", "0918423204", "091842320411", "+6391842320", "08184232041", ""]) {
      expect(normalizeMobile(bad)).toBeNull();
      expect(mobileSchema.safeParse(bad).success).toBe(false);
    }
  });
  it("guest details: email is optional, occasion must be known", async () => {
    const ok = guestDetailsSchema.safeParse({ guest_name: "Ana", mobile: "09184232041", email: "", occasion: "birthday" });
    expect(ok.success && ok.data).toMatchObject({ mobile: "+639184232041", email: null, requests: "" });
    expect(guestDetailsSchema.safeParse({ guest_name: "Ana", mobile: "09184232041", email: "nope", occasion: "birthday" }).success).toBe(false);
    expect(guestDetailsSchema.safeParse({ guest_name: "Ana", mobile: "09184232041", occasion: "rave" }).success).toBe(false);
  });
});
