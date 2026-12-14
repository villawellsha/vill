import { describe, expect, it } from "vitest";
import { roleForPassword } from "@/lib/auth";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { authConfig, createSessionToken, routeDecision, verifySessionToken } from "@/lib/session";
import { freshDb } from "./helpers";

const SECRET = "test-secret";
const DAY = 24 * 60 * 60 * 1000;

describe("session cookie", () => {
  it("carries the role and survives a round trip", async () => {
    expect(await verifySessionToken(await createSessionToken("owner", SECRET), SECRET)).toBe("owner");
    expect(await verifySessionToken(await createSessionToken("viewer", SECRET), SECRET)).toBe("viewer");
  });

  it("cannot be upgraded from viewer to owner by editing it", async () => {
    const token = await createSessionToken("viewer", SECRET);
    expect(await verifySessionToken(token.replace(/^viewer/, "owner"), SECRET)).toBeNull();
  });

  it("is rejected when altered, signed with another secret, expired or malformed", async () => {
    const now = Date.now();
    const token = await createSessionToken("owner", SECRET, now);
    const [role, expires, signature] = token.split(".");
    expect(await verifySessionToken(`${role}.${Number(expires) + 1}.${signature}`, SECRET, now)).toBeNull();
    expect(await verifySessionToken(token, "another-secret", now)).toBeNull();
    expect(await verifySessionToken(token, SECRET, now + 29 * DAY)).toBe("owner");
    expect(await verifySessionToken(token, SECRET, now + 31 * DAY)).toBeNull();
    for (const bad of [undefined, "", "owner", "owner.1", "admin.9999999999999.ab", `${token}.x`, "owner.abc.zz"]) {
      expect(await verifySessionToken(bad, SECRET, now)).toBeNull();
    }
  });
});

describe("login configuration", () => {
  it("the password decides the role; viewer login is unavailable when VIEWER_PASSWORD is unset", () => {
    const both = authConfig({ ADMIN_PASSWORD: "own", VIEWER_PASSWORD: "view", SESSION_SECRET: "s", NODE_ENV: "production" });
    if (!both.ready) throw new Error("expected ready");
    expect(roleForPassword("own", both)).toBe("owner");
    expect(roleForPassword("view", both)).toBe("viewer");
    expect(roleForPassword("nope", both)).toBeNull();
    const ownerOnly = authConfig({ ADMIN_PASSWORD: "own", SESSION_SECRET: "s", NODE_ENV: "production" });
    if (!ownerOnly.ready) throw new Error("expected ready");
    expect(ownerOnly.viewer).toBeNull();
    expect(roleForPassword("view", ownerOnly)).toBeNull();
    expect(roleForPassword("", ownerOnly)).toBeNull();
  });

  it("refuses login when the two passwords are identical", () => {
    expect(authConfig({ ADMIN_PASSWORD: "same", VIEWER_PASSWORD: "same", SESSION_SECRET: "s" }).ready).toBe(false);
    // In development the owner default is "admin": a viewer password of "admin" collides too.
    expect(authConfig({ VIEWER_PASSWORD: "admin" }).ready).toBe(false);
  });

  it("refuses login in production until ADMIN_PASSWORD and SESSION_SECRET are set", () => {
    expect(authConfig({ NODE_ENV: "production" }).ready).toBe(false);
    expect(authConfig({ NODE_ENV: "production", ADMIN_PASSWORD: "x" }).ready).toBe(false);
    expect(authConfig({ NODE_ENV: "production", SESSION_SECRET: "x" }).ready).toBe(false);
    expect(authConfig({ NODE_ENV: "production", ADMIN_PASSWORD: "x", SESSION_SECRET: "y" }).ready).toBe(true);
    const dev = authConfig({ NODE_ENV: "development" });
    expect(dev.ready && dev.usingDefaults).toBe(true);
  });
});

describe("route protection", () => {
  it("sends anyone without a session to /login", () => {
    for (const path of ["/", "/review", "/entry", "/metrics", "/entry/template"]) expect(routeDecision(null, path)).toEqual({ redirect: "/login" });
    expect(routeDecision(null, "/login")).toBe("next");
  });

  it("lets a viewer open the dashboard and the review only", () => {
    expect(routeDecision("viewer", "/")).toBe("next");
    expect(routeDecision("viewer", "/review")).toBe("next");
    for (const path of ["/entry", "/metrics", "/entry/template", "/review/anything", "/nothing-here"]) {
      expect(routeDecision("viewer", path)).toEqual({ redirect: "/" });
    }
  });

  it("lets the owner open everything", () => {
    for (const path of ["/", "/review", "/entry", "/metrics", "/entry/template"]) expect(routeDecision("owner", path)).toBe("next");
    expect(routeDecision("owner", "/login")).toEqual({ redirect: "/" });
  });
});

describe("login lockout", () => {
  it("locks an IP for 15 minutes after five failures, and only that IP", async () => {
    const db = await freshDb();
    const t0 = new Date("2026-12-14T02:00:00Z");
    for (let i = 0; i < 4; i++) await recordFailure(db, "1.1.1.1", t0);
    expect(await lockedMinutes(db, "1.1.1.1", t0)).toBe(0);
    await recordFailure(db, "1.1.1.1", t0);
    expect(await lockedMinutes(db, "1.1.1.1", t0)).toBe(15);
    expect(await lockedMinutes(db, "2.2.2.2", t0)).toBe(0);
    expect(await lockedMinutes(db, "1.1.1.1", new Date(t0.getTime() + 14 * 60000))).toBe(1);
    expect(await lockedMinutes(db, "1.1.1.1", new Date(t0.getTime() + 15 * 60000))).toBe(0);
    // After the lock runs out the count starts again.
    const later = new Date(t0.getTime() + 16 * 60000);
    await recordFailure(db, "1.1.1.1", later);
    expect(await lockedMinutes(db, "1.1.1.1", later)).toBe(0);
  });

  it("a successful login clears the count", async () => {
    const db = await freshDb();
    for (let i = 0; i < 4; i++) await recordFailure(db, "3.3.3.3");
    await clearFailures(db, "3.3.3.3");
    await recordFailure(db, "3.3.3.3");
    expect(await lockedMinutes(db, "3.3.3.3")).toBe(0);
  });
});
