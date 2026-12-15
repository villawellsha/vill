// SPEC-07 section 8, test 4 (this app's side): the suite session is accepted
// beside the app's own login, and each role reaches exactly its pages and actions.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { actionAllowed } from "@/lib/access";
import { createSessionToken, landingPath, mayOpen, resolveActor, SESSION_COOKIE } from "@/lib/session";
import { createSessionValue, SUITE_SESSION_COOKIE, type SuiteRole } from "@/lib/suite/session";
import { postAdjustment, postCostCorrection, postReceipt, rebuildFromLedger } from "@/lib/stock";
import type { Actor } from "@/lib/types";
import { middleware } from "@/middleware";
import { fixture } from "./helpers";
import { runtime, SUITE_ENV, SUITE_SESSION_SECRET } from "./suite-helpers";

const q = (n: number) => n * 1000;
const OWN_SECRET = "own-session-secret-for-tests";
const saved = { ...process.env };

beforeEach(() => {
  Object.assign(process.env, SUITE_ENV, { OWNER_PASSWORD: "owner-pass", STAFF_PASSWORD: "staff-pass", SESSION_SECRET: OWN_SECRET });
});
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
});

const suiteCookie = (role: SuiteRole, name = "Maria S.") => createSessionValue(runtime(), { role, name });

const PAGES = [
  "/", "/dashboard", "/items", "/items/3", "/items/3/edit", "/items/new", "/receive", "/use", "/count", "/count/2", "/movements", "/movements/doc/USE-2612-0001",
  "/reports", "/reports/download", "/settings", "/reconciliation", "/debug", "/integration",
];
const STAFF_PAGES = ["/items", "/items/3", "/receive", "/use", "/count", "/count/2", "/movements", "/movements/doc/USE-2612-0001"];
const MANAGER_BLOCKED = ["/debug", "/integration"];

async function visit(path: string, cookies: Record<string, string>): Promise<{ status: number; location: string | null }> {
  const request = new NextRequest(`https://stock.test${path}`, { headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") } });
  const response = await middleware(request);
  const location = response.headers.get("location");
  return { status: response.status, location: location ? new URL(location).pathname + new URL(location).search : null };
}

describe("SPEC-07 test 4: the suite session in this app", () => {
  it("maps the three suite roles as the section 5 table says, with the name from the suite session", async () => {
    expect(await resolveActor(undefined, await suiteCookie("owner", "Olive R."))).toEqual({ role: "owner", name: "Olive R.", via: "suite" });
    expect(await resolveActor(undefined, await suiteCookie("manager", "Jose R."))).toEqual({ role: "owner", name: "Jose R.", manager: true, via: "suite" });
    expect(await resolveActor(undefined, await suiteCookie("staff", "Ana D."))).toEqual({ role: "staff", name: "Ana D.", via: "suite" });
  });

  it("still accepts the app's own session, and the suite session wins when both are present", async () => {
    const own = await createSessionToken({ role: "staff", name: "Sam" }, OWN_SECRET);
    expect(await resolveActor(own, undefined)).toEqual({ role: "staff", name: "Sam", via: "own" });
    expect(await resolveActor(own, await suiteCookie("owner", "Olive R."))).toMatchObject({ role: "owner", name: "Olive R.", via: "suite" });
    expect(await resolveActor(own, "garbage.value")).toEqual({ role: "staff", name: "Sam", via: "own" });
  });

  it("rejects a suite cookie signed with the wrong secret, expired, or with an unknown role", async () => {
    const wrongSecret = await createSessionValue(runtime(undefined, { ...SUITE_ENV, SUITE_SESSION_SECRET: "another-session-secret-0123456789-zzzz" }), { role: "owner", name: "Olive" });
    expect(await resolveActor(undefined, wrongSecret)).toBeNull();

    const old = { ...runtime(), now: () => new Date(Date.now() - 13 * 60 * 60 * 1000) };
    expect(await resolveActor(undefined, await createSessionValue(old, { role: "owner", name: "Olive" }))).toBeNull();

    // A cookie that is correctly signed but carries a role this suite does not have.
    const { createHmac } = await import("node:crypto");
    const body = Buffer.from(JSON.stringify({ k: "s", role: "admin", name: "Olive", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    const forged = `${body}.${createHmac("sha256", SUITE_SESSION_SECRET).update(body).digest("hex")}`;
    expect(await resolveActor(undefined, forged)).toBeNull();

    // With SUITE_SESSION_SECRET unset no suite cookie is accepted at all.
    const good = await suiteCookie("owner");
    delete process.env.SUITE_SESSION_SECRET;
    expect(await resolveActor(undefined, good)).toBeNull();
  });

  it("each role may open exactly its pages", () => {
    const owner: Actor = { role: "owner", name: "O" };
    const manager: Actor = { role: "owner", name: "M", manager: true };
    const staff: Actor = { role: "staff", name: "S" };
    expect(PAGES.filter((p) => mayOpen(owner, p))).toEqual(PAGES);
    expect(PAGES.filter((p) => !mayOpen(manager, p))).toEqual(MANAGER_BLOCKED);
    expect(PAGES.filter((p) => mayOpen(staff, p))).toEqual(STAFF_PAGES);
    expect([landingPath(owner), landingPath(manager), landingPath(staff)]).toEqual(["/dashboard", "/dashboard", "/use"]);
  });

  it("the middleware enforces it for a suite cookie, and lets /api/suite/ through to its own signature check", async () => {
    const owner = { [SUITE_SESSION_COOKIE]: await suiteCookie("owner") };
    const manager = { [SUITE_SESSION_COOKIE]: await suiteCookie("manager") };
    const staff = { [SUITE_SESSION_COOKIE]: await suiteCookie("staff") };
    for (const page of PAGES) {
      expect((await visit(page, owner)).location, `owner ${page}`).toBeNull();
      expect((await visit(page, manager)).location, `manager ${page}`).toBe(MANAGER_BLOCKED.includes(page) ? "/dashboard" : null);
      expect((await visit(page, staff)).location, `staff ${page}`).toBe(STAFF_PAGES.includes(page) ? null : "/use");
      expect((await visit(page, {})).location, `nobody ${page}`).toBe("/login");
      expect((await visit(page, { [SUITE_SESSION_COOKIE]: "bad.cookie" })).location).toBe("/login");
    }
    // The app's own cookie still works as before.
    const ownStaff = { [SESSION_COOKIE]: await createSessionToken({ role: "staff", name: "Sam" }, OWN_SECRET) };
    expect((await visit("/use", ownStaff)).location).toBeNull();
    expect((await visit("/dashboard", ownStaff)).location).toBe("/use");
    for (const path of ["/api/suite/health", "/api/suite/events", "/api/suite/enter?t=x", "/api/suite/kpi?week=2026-12-07"]) {
      expect((await visit(path, {})).location, path).toBeNull();
    }
  });

  it("each role is rejected by the actions it may not use", async () => {
    const owner: Actor = { role: "owner", name: "O" };
    const manager: Actor = { role: "owner", name: "M", manager: true };
    const staff: Actor = { role: "staff", name: "S" };
    expect([actionAllowed("any", owner), actionAllowed("owner", owner), actionAllowed("full-owner", owner)]).toEqual([true, true, true]);
    expect([actionAllowed("any", manager), actionAllowed("owner", manager), actionAllowed("full-owner", manager)]).toEqual([true, true, false]);
    expect([actionAllowed("any", staff), actionAllowed("owner", staff), actionAllowed("full-owner", staff)]).toEqual([true, false, false]);
    expect(actionAllowed("any", null)).toBe(false);

    // And the rules underneath refuse again, whatever the action wrapper did.
    const f = await fixture();
    const id = await f.addItem({ name: "Soap" });
    await postReceipt(f.db, manager, { lines: [{ itemId: id, qty: q(10), unitCost: 5 }] });
    await postAdjustment(f.db, manager, { itemId: id, qtyDelta: q(-1), reason: "lost" }); // a manager may adjust
    await expect(postCostCorrection(f.db, manager, { itemId: id, newCost: 1, reason: "x" })).rejects.toThrow(/owner/i);
    await expect(rebuildFromLedger(f.db, manager)).rejects.toThrow(/owner/i);
    await expect(postAdjustment(f.db, staff, { itemId: id, qtyDelta: q(-1), reason: "lost" })).rejects.toThrow(/owner/i);
    expect(await f.item(id)).toMatchObject({ qty: 9000, avg_cost: 5 });
  });
});
