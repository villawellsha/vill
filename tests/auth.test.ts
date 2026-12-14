import { afterEach, describe, expect, it, vi } from "vitest";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { authConfig, createSessionToken, staffMayOpen, verifySessionToken } from "@/lib/session";
import { emptyDb } from "./helpers";

afterEach(() => vi.unstubAllEnvs());

describe("session cookie", () => {
  it("carries the role and name, and rejects tampering and expiry", async () => {
    const token = await createSessionToken({ role: "staff", name: "Liza Ñ" }, "secret", 1_000);
    expect(await verifySessionToken(token, "secret", 2_000)).toEqual({ role: "staff", name: "Liza Ñ" });
    expect(await verifySessionToken(token, "other-secret", 2_000)).toBeNull();
    expect(await verifySessionToken(token, "secret", 1_000 + 12 * 60 * 60 * 1000 + 1)).toBeNull();
    // Swapping the payload for an owner one keeps the old signature: refused.
    const forged = btoa(JSON.stringify({ r: "owner", n: "Liza", e: 9e15 })).replace(/=+$/, "");
    expect(await verifySessionToken(`${forged}.${token.split(".")[1]}`, "secret", 2_000)).toBeNull();
    expect(await verifySessionToken("", "secret")).toBeNull();
    expect(await verifySessionToken("a.b.c", "secret")).toBeNull();
  });
});

describe("auth configuration", () => {
  it("production refuses login until OWNER_PASSWORD and SESSION_SECRET are set", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OWNER_PASSWORD", "");
    vi.stubEnv("STAFF_PASSWORD", "");
    vi.stubEnv("SESSION_SECRET", "");
    expect(authConfig()).toEqual({ ready: false, reason: "missing" });
    vi.stubEnv("OWNER_PASSWORD", "one");
    expect(authConfig()).toEqual({ ready: false, reason: "missing" });
    vi.stubEnv("SESSION_SECRET", "s");
    expect(authConfig()).toEqual({ ready: true, ownerPassword: "one", staffPassword: null, secret: "s", usingDefaults: false });
  });
  it("refuses login entirely when the two passwords are identical", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OWNER_PASSWORD", "same");
    vi.stubEnv("STAFF_PASSWORD", "same");
    vi.stubEnv("SESSION_SECRET", "s");
    expect(authConfig()).toEqual({ ready: false, reason: "identical" });
  });
  it("development falls back to owner / staff with a warning flag", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("OWNER_PASSWORD", "");
    vi.stubEnv("STAFF_PASSWORD", "");
    vi.stubEnv("SESSION_SECRET", "");
    expect(authConfig()).toMatchObject({ ready: true, ownerPassword: "owner", staffPassword: "staff", usingDefaults: true });
  });
});

describe("staff pages", () => {
  it("staff may open receive, use, count, items (read) and movements only", () => {
    for (const path of ["/use", "/receive", "/count", "/count/3", "/movements", "/movements/doc/RCV-2612-0001", "/items", "/items/12"]) expect(staffMayOpen(path)).toBe(true);
    for (const path of ["/", "/dashboard", "/reports", "/reports/download", "/settings", "/debug", "/items/new", "/items/12/edit", "/user"]) expect(staffMayOpen(path)).toBe(false);
  });
});

describe("login lockout", () => {
  it("five failures lock an IP for 15 minutes; success clears the count", async () => {
    const db = await emptyDb();
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) await recordFailure(db, "1.2.3.4", now);
    expect(await lockedMinutes(db, "1.2.3.4", now)).toBe(0);
    await recordFailure(db, "1.2.3.4", now);
    expect(await lockedMinutes(db, "1.2.3.4", now)).toBe(15);
    expect(await lockedMinutes(db, "5.6.7.8", now)).toBe(0);
    expect(await lockedMinutes(db, "1.2.3.4", now + 15 * 60 * 1000)).toBe(0);
    // After the lock runs out the count starts again.
    await recordFailure(db, "1.2.3.4", now + 16 * 60 * 1000);
    expect(await lockedMinutes(db, "1.2.3.4", now + 16 * 60 * 1000)).toBe(0);
    await recordFailure(db, "9.9.9.9", now);
    await clearFailures(db, "9.9.9.9");
    for (let i = 0; i < 4; i++) await recordFailure(db, "9.9.9.9", now);
    expect(await lockedMinutes(db, "9.9.9.9", now)).toBe(0);
  });
});
