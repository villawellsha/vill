import { describe, expect, it } from "vitest";
import { createSessionToken, verifySessionToken } from "@/lib/session";

describe("session cookie", () => {
  it("accepts a fresh token and rejects tampering, the wrong secret and expiry", async () => {
    const now = Date.now();
    const token = await createSessionToken("secret-a", now);
    expect(await verifySessionToken(token, "secret-a", now)).toBe(true);
    expect(await verifySessionToken(token, "secret-b", now)).toBe(false);
    const [expires, signature] = token.split(".");
    expect(await verifySessionToken(`${Number(expires) + 1000}.${signature}`, "secret-a", now)).toBe(false);
    expect(await verifySessionToken(token, "secret-a", now + 12 * 60 * 60 * 1000 + 1)).toBe(false);
    expect(await verifySessionToken(undefined, "secret-a")).toBe(false);
    expect(await verifySessionToken("garbage", "secret-a")).toBe(false);
  });
});
