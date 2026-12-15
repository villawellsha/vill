import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createEnterToken, createSessionValue, redeemEnterToken, sessionFromRequest, SUITE_SESSION_COOKIE, verifySessionValue } from "../session";
import type { SuiteRuntime } from "../types";
import { freshDb, HOUR, makeClock, runtime, SESSION_SECRET, type Clock, type Env, type TestDb } from "./helpers";

// SPEC-07 section 8, test 4: the part that belongs to the kit (the role table is each app's test).

let db: TestDb;
let clock: Clock;
const rt = (app: "kpi" | "stock" | "book" = "stock", env: Env = {}): SuiteRuntime => runtime(app, clock, undefined, env);
const WRONG = { SUITE_SESSION_SECRET: "a-different-session-secret-0123456789" };

beforeAll(async () => {
  db = await freshDb();
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.reset();
  clock = makeClock();
});

/** Signs any payload the way the kit does, so tests can forge odd ones with the right or wrong key. */
async function forge(payload: unknown, secret = SESSION_SECRET): Promise<string> {
  const { createHmac } = await import("node:crypto");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("hex")}`;
}
const seconds = (ms = 0) => Math.floor((clock.now().getTime() + ms) / 1000);

describe("suite session cookie", () => {
  it("round-trips each of the three roles", async () => {
    for (const role of ["owner", "manager", "staff"] as const) {
      const value = await createSessionValue(rt("kpi"), { role, name: "Maria S." });
      expect(await verifySessionValue(rt("stock"), value)).toEqual({ role, name: "Maria S.", exp: seconds(12 * HOUR) });
    }
  });

  it("keeps a name with accents intact", async () => {
    const value = await createSessionValue(rt(), { role: "staff", name: "Niño Peñaflor" });
    expect((await verifySessionValue(rt(), value))?.name).toBe("Niño Peñaflor");
  });

  it("has the documented format: base64url(JSON) + '.' + hex HMAC-SHA256", async () => {
    const value = await createSessionValue(rt(), { role: "owner", name: "A" });
    expect(value).toMatch(/^[A-Za-z0-9_-]+\.[0-9a-f]{64}$/);
    const payload = JSON.parse(Buffer.from(value.split(".")[0], "base64url").toString());
    expect(await forge(payload)).toBe(value);
    expect(await verifySessionValue(rt(), await forge({ k: "s", role: "manager", name: "B", exp: seconds(HOUR) }))).toMatchObject({ role: "manager", name: "B" });
  });

  it("rejects a cookie signed with the wrong secret", async () => {
    const value = await createSessionValue(rt("kpi", WRONG), { role: "owner", name: "A" });
    expect(await verifySessionValue(rt(), value)).toBeNull();
  });

  it("rejects an expired cookie, and accepts it just before", async () => {
    const value = await createSessionValue(rt(), { role: "owner", name: "A" });
    clock.advance(12 * HOUR - 1000);
    expect(await verifySessionValue(rt(), value)).not.toBeNull();
    clock.advance(1000);
    expect(await verifySessionValue(rt(), value)).toBeNull();
  });

  it("rejects an unknown role, even when correctly signed", async () => {
    for (const role of ["admin", "Owner", "", null, 1]) {
      expect(await verifySessionValue(rt(), await forge({ k: "s", role, name: "A", exp: seconds(HOUR) }))).toBeNull();
    }
    await expect(createSessionValue(rt(), { role: "admin" as "owner", name: "A" })).rejects.toThrow();
  });

  it("rejects a tampered payload, a missing signature and plain rubbish", async () => {
    const value = await createSessionValue(rt(), { role: "staff", name: "A" });
    const [body, sig] = value.split(".");
    const promoted = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), role: "owner" })).toString("base64url");
    for (const bad of [`${promoted}.${sig}`, body, `${body}.`, `${body}.${sig.slice(0, 10)}`, `${body}.${"0".repeat(64)}`, "", ".", "a.b.c", "%%%.zz"]) {
      expect(await verifySessionValue(rt(), bad)).toBeNull();
    }
  });

  it("rejects a lifetime longer than 12 hours and a missing or odd expiry", async () => {
    for (const exp of [seconds(13 * HOUR), undefined, "soon", seconds(HOUR) + 0.5]) {
      expect(await verifySessionValue(rt(), await forge({ k: "s", role: "owner", name: "A", exp }))).toBeNull();
    }
  });

  it("rejects everything while SUITE_SESSION_SECRET is unset, or equal to SUITE_SECRET", async () => {
    const value = await createSessionValue(rt(), { role: "owner", name: "A" });
    expect(await verifySessionValue(rt("stock", { SUITE_SESSION_SECRET: undefined }), value)).toBeNull();
    await expect(createSessionValue(rt("stock", { SUITE_SESSION_SECRET: undefined }), { role: "owner", name: "A" })).rejects.toThrow();
    const same = { SUITE_SECRET: SESSION_SECRET };
    expect(await verifySessionValue(rt("stock", same), value)).toBeNull();
  });

  it("reads the session from a request's Cookie header", async () => {
    const value = await createSessionValue(rt(), { role: "manager", name: "B" });
    const request = new Request("https://stock.test/items", { headers: { cookie: `theme=dark; ${SUITE_SESSION_COOKIE}=${value}; other=1` } });
    expect(await sessionFromRequest(request, rt())).toMatchObject({ role: "manager", name: "B" });
    expect(await sessionFromRequest(new Request("https://stock.test/items"), rt())).toBeNull();
    expect(await sessionFromRequest(new Request("https://stock.test/items", { headers: { cookie: `${SUITE_SESSION_COOKIE}=nonsense` } }), rt())).toBeNull();
  });
});

describe("enter token (launcher hand-off)", () => {
  const token = (env: Env = {}) => createEnterToken(rt("kpi", env), { role: "manager", name: "Maria S.", target: "stock" });

  it("lets the person in once", async () => {
    const t = await token();
    expect(await redeemEnterToken(db, t, rt("stock"))).toEqual({ role: "manager", name: "Maria S." });
  });

  it("rejects the same token used again", async () => {
    const t = await token();
    expect(await redeemEnterToken(db, t, rt("stock"))).not.toBeNull();
    expect(await redeemEnterToken(db, t, rt("stock"))).toBeNull();
    clock.advance(30_000);
    expect(await redeemEnterToken(db, t, rt("stock"))).toBeNull();
  });

  it("rejects the same token raced by two requests all but once", async () => {
    const t = await token();
    const results = await Promise.all([1, 2, 3].map(() => redeemEnterToken(db, t, rt("stock"))));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("two different tokens both work", async () => {
    expect(await redeemEnterToken(db, await token(), rt("stock"))).not.toBeNull();
    expect(await redeemEnterToken(db, await token(), rt("stock"))).not.toBeNull();
  });

  it("rejects a token after 60 seconds, and one claiming a longer life", async () => {
    const t = await token();
    clock.advance(60_000);
    expect(await redeemEnterToken(db, t, rt("stock"))).toBeNull();
    const long = await forge({ k: "e", role: "owner", name: "A", exp: seconds(HOUR), nonce: "n-long-000000000000", aud: "stock" });
    expect(await redeemEnterToken(db, long, rt("stock"))).toBeNull();
  });

  it("rejects a token signed with the wrong secret, and does not use up a nonce for it", async () => {
    expect(await redeemEnterToken(db, await token(WRONG), rt("stock"))).toBeNull();
    expect(await db.all("select nonce from suite_nonces")).toEqual([]);
  });

  it("rejects a token with an unknown role", async () => {
    const t = await forge({ k: "e", role: "admin", name: "A", exp: seconds(30_000), nonce: "n-role-0000000000000", aud: "stock" });
    expect(await redeemEnterToken(db, t, rt("stock"))).toBeNull();
  });

  it("rejects a token made for a different app", async () => {
    expect(await redeemEnterToken(db, await token(), rt("book"))).toBeNull();
  });

  it("rejects a token without a nonce, and a tampered one", async () => {
    expect(await redeemEnterToken(db, await forge({ k: "e", role: "owner", name: "A", exp: seconds(30_000), aud: "stock" }), rt("stock"))).toBeNull();
    const t = await token();
    expect(await redeemEnterToken(db, `${t.slice(0, -1)}${t.endsWith("0") ? "1" : "0"}`, rt("stock"))).toBeNull();
    expect(await redeemEnterToken(db, "", rt("stock"))).toBeNull();
  });

  it("a session cookie is not an enter token, and an enter token is not a session cookie", async () => {
    const cookie = await createSessionValue(rt("kpi"), { role: "owner", name: "A" });
    expect(await redeemEnterToken(db, cookie, rt("stock"))).toBeNull();
    expect(await verifySessionValue(rt("stock"), await token())).toBeNull();
  });

  it("rejects everything while SUITE_SESSION_SECRET is unset", async () => {
    const t = await token();
    expect(await redeemEnterToken(db, t, rt("stock", { SUITE_SESSION_SECRET: undefined }))).toBeNull();
  });

  it("forgets used nonces once they can no longer matter", async () => {
    await redeemEnterToken(db, await token(), rt("stock"));
    clock.advance(HOUR);
    await redeemEnterToken(db, await token(), rt("stock"));
    expect(await db.all("select nonce from suite_nonces")).toHaveLength(1);
  });
});
