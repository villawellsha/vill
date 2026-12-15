import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db-core";
import { openTile, tilesFor } from "@/lib/launcher";
import { MAX_FAILURES } from "@/lib/lockout";
import { accessDecision, effectiveRole, kpiRoleFor, ROLE_APPS } from "@/lib/suite-access";
import { attemptSuiteLogin, cleanLoginName, suiteLoginConfig, suiteRoleForPassword } from "@/lib/suite-login";
import { readSuiteConfig } from "@/lib/suite/config";
import { redeemEnterToken, verifySessionValue, type SuiteRole } from "@/lib/suite/session";
import { suiteDb } from "@/lib/suite-db";
import { makeClock, SESSION_SECRET, stubNetwork, suiteEnv, suiteFreshDb, testSuite } from "./suite-helpers";

// SPEC-07 section 8, test 4 (kpi's side) and the launcher's login rules.

const PAGES = ["/", "/review", "/entry", "/metrics", "/entry/template", "/integration"];

describe("suite session: who reaches what in the dashboard (section 5 table)", () => {
  it("maps Owner to owner, Manager to viewer and Staff to no access", () => {
    expect(kpiRoleFor("owner")).toBe("owner");
    expect(kpiRoleFor("manager")).toBe("viewer");
    expect(kpiRoleFor("staff")).toBeNull();
  });

  it("an Owner suite session opens every page", () => {
    for (const path of PAGES) expect(accessDecision({ own: null, suite: "owner" }, path)).toBe("next");
  });

  it("a Manager suite session is a viewer: dashboard and review only", () => {
    expect(accessDecision({ own: null, suite: "manager" }, "/")).toBe("next");
    expect(accessDecision({ own: null, suite: "manager" }, "/review")).toBe("next");
    for (const path of ["/entry", "/metrics", "/entry/template", "/integration"]) {
      expect(accessDecision({ own: null, suite: "manager" }, path)).toEqual({ redirect: "/" });
    }
  });

  it("a Staff suite session has no access and is sent back to the launcher", () => {
    for (const path of PAGES) expect(accessDecision({ own: null, suite: "staff" }, path)).toEqual({ redirect: "/suite?notice=no-access" });
    // The app's own login stays reachable as the fallback.
    expect(accessDecision({ own: null, suite: "staff" }, "/login")).toBe("next");
  });

  it("the app's own session still works alone, and wins when both are present", () => {
    expect(accessDecision({ own: "owner", suite: null }, "/entry")).toBe("next");
    expect(accessDecision({ own: "viewer", suite: null }, "/entry")).toEqual({ redirect: "/" });
    expect(accessDecision({ own: null, suite: null }, "/")).toEqual({ redirect: "/login" });
    expect(effectiveRole("viewer", "owner")).toBe("viewer");
    expect(effectiveRole("owner", "staff")).toBe("owner");
    expect(accessDecision({ own: "owner", suite: "staff" }, "/metrics")).toBe("next");
  });

  it("the launcher and the signed endpoints are never behind the login", () => {
    for (const who of [{ own: null, suite: null }, { own: null, suite: "staff" as const }, { own: "viewer" as const, suite: null }]) {
      for (const path of ["/suite", "/suite/open/book", "/api/suite/health", "/api/suite/events", "/api/suite/cron", "/api/suite/enter"]) {
        expect(accessDecision(who, path)).toBe("next");
      }
    }
    // Nothing else slips through on a look-alike path.
    expect(accessDecision({ own: null, suite: null }, "/suitex")).toEqual({ redirect: "/login" });
    expect(accessDecision({ own: null, suite: null }, "/api/suitex/health")).toEqual({ redirect: "/login" });
  });
});

describe("suite session cookie", () => {
  const clock = makeClock();
  const net = stubNetwork();
  let db: Db;
  beforeEach(async () => {
    db = await suiteFreshDb();
  });

  it("is rejected when signed with the wrong secret, expired, or carrying an unknown role", async () => {
    const suite = testSuite(db, suiteEnv(), net, clock);
    const value = await suite.createSession({ role: "manager", name: "Maria S." });
    expect(await suite.verifySession(value)).toMatchObject({ role: "manager", name: "Maria S." });

    const other = testSuite(db, suiteEnv({ SUITE_SESSION_SECRET: "another-session-secret-0123456789-xyz" }), net, clock);
    expect(await other.verifySession(value)).toBeNull();

    const later = makeClock("2026-12-15T14:00:01.000Z"); // 12 hours and a second on
    expect(await testSuite(db, suiteEnv(), net, later).verifySession(value)).toBeNull();

    // A correctly signed value with a role the suite does not know.
    const { hmacHex, base64UrlEncode } = await import("@/lib/suite/crypto");
    const body = base64UrlEncode(JSON.stringify({ k: "s", role: "admin", name: "X", exp: Math.floor(clock.now().getTime() / 1000) + 600 }));
    expect(await verifySessionValue(suite.runtime(), `${body}.${await hmacHex(SESSION_SECRET, body)}`)).toBeNull();
    expect(await suite.verifySession(undefined)).toBeNull();
    expect(await suite.verifySession("owner.99999999999999.deadbeef")).toBeNull();
  });
});

describe("launcher: tiles per role", () => {
  const config = readSuiteConfig("kpi", suiteEnv());

  it("each role gets exactly the apps in the section 5 table", () => {
    expect(ROLE_APPS.owner).toEqual(["book", "stock", "shop", "hr", "kpi"]);
    expect(ROLE_APPS.manager).toEqual(["book", "stock", "shop", "kpi"]);
    expect(ROLE_APPS.staff).toEqual(["book", "stock"]);
    expect(tilesFor("owner", config).map((t) => t.app)).toEqual(["book", "stock", "shop", "hr", "kpi"]);
    expect(tilesFor("manager", config).map((t) => t.app)).toEqual(["book", "stock", "shop", "kpi"]);
    expect(tilesFor("staff", config).map((t) => t.app)).toEqual(["book", "stock"]);
  });

  it("an app with no address has no tile; the dashboard's own tile needs none", () => {
    const some = readSuiteConfig("kpi", suiteEnv({ SUITE_URL_SHOP: undefined, SUITE_URL_KPI: undefined }));
    expect(tilesFor("owner", some).map((t) => t.app)).toEqual(["book", "stock", "hr", "kpi"]);
  });

  it("tile links carry no token: it is made on click", () => {
    for (const tile of tilesFor("owner", config)) expect(tile.href).toBe(tile.app === "kpi" ? "/" : `/suite/open/${tile.app}`);
  });
});

describe("launcher: opening a tile", () => {
  const clock = makeClock();
  const net = stubNetwork();
  let db: Db;
  beforeEach(async () => {
    db = await suiteFreshDb();
  });

  it("makes a fresh single-use token for the target app, only for a role that may open it", async () => {
    const suite = testSuite(db, suiteEnv(), net, clock);
    const session = { role: "manager" as SuiteRole, name: "Maria S." };
    const first = await openTile(suite, session, "stock");
    const second = await openTile(suite, session, "stock");
    expect(first).toMatch(/^https:\/\/stock\.test\/api\/suite\/enter\?t=/);
    expect(second).not.toBe(first);

    // The stock app would accept it once (same secret, audience stock) and kpi would not.
    const token = decodeURIComponent(first.split("?t=")[1]);
    const asStock = { config: readSuiteConfig("stock", suiteEnv()), now: clock.now };
    expect(await redeemEnterToken(suiteDb(db), token, suite.runtime())).toBeNull();
    expect(await redeemEnterToken(suiteDb(db), token, asStock)).toEqual({ role: "manager", name: "Maria S." });
    expect(await redeemEnterToken(suiteDb(db), token, asStock)).toBeNull();

    expect(await openTile(suite, session, "hr")).toBe("/suite?notice=no-access");
    expect(await openTile(suite, { ...session, role: "staff" }, "shop")).toBe("/suite?notice=no-access");
    expect(await openTile(suite, { ...session, role: "staff" }, "kpi")).toBe("/suite?notice=no-access");
    expect(await openTile(suite, { ...session, role: "owner" }, "kpi")).toBe("/");
    expect(await openTile(suite, session, "site")).toBe("/suite?notice=no-access");
    expect(await openTile(suite, session, "nonsense")).toBe("/suite?notice=no-access");
    expect(await openTile(suite, null, "stock")).toBe("/suite");
    expect(net.calls).toHaveLength(0);
  });

  it("an app whose address is not set cannot be opened", async () => {
    const suite = testSuite(db, suiteEnv({ SUITE_URL_STOCK: undefined }), net, clock);
    expect(await openTile(suite, { role: "owner", name: "A" }, "stock")).toBe("/suite?notice=no-access");
  });
});

describe("launcher: login rules", () => {
  it("the password decides the role", () => {
    const config = suiteLoginConfig(suiteEnv());
    if (!config.ready) throw new Error(config.reason);
    expect(suiteRoleForPassword("owner-pass", config)).toBe("owner");
    expect(suiteRoleForPassword("manager-pass", config)).toBe("manager");
    expect(suiteRoleForPassword("staff-pass", config)).toBe("staff");
    expect(suiteRoleForPassword("nope", config)).toBeNull();
    expect(suiteRoleForPassword("", config)).toBeNull();
  });

  it("is switched off, with a clear message, unless all three passwords are set and different", () => {
    for (const extra of [
      { SUITE_STAFF_PASSWORD: undefined },
      { SUITE_OWNER_PASSWORD: "" },
      { SUITE_MANAGER_PASSWORD: "owner-pass" },
      { SUITE_STAFF_PASSWORD: "manager-pass" },
      { SUITE_STAFF_PASSWORD: "owner-pass" },
    ]) {
      const config = suiteLoginConfig(suiteEnv(extra));
      expect(config.ready).toBe(false);
      if (!config.ready) expect(config.reason).toMatch(/^Suite login is switched off: /);
    }
    const same = suiteLoginConfig(suiteEnv({ SUITE_MANAGER_PASSWORD: "owner-pass" }));
    if (!same.ready) expect(same.reason).toMatch(/must all be different/);
    const unset = suiteLoginConfig(suiteEnv({ SUITE_STAFF_PASSWORD: undefined }));
    if (!unset.ready) expect(unset.reason).toMatch(/SUITE_STAFF_PASSWORD/);
  });

  it("is switched off when SUITE_SESSION_SECRET is unusable", () => {
    expect(suiteLoginConfig(suiteEnv({ SUITE_SESSION_SECRET: undefined })).ready).toBe(false);
    expect(suiteLoginConfig(suiteEnv({ SUITE_SESSION_SECRET: suiteEnv().SUITE_SECRET })).ready).toBe(false);
  });

  it("a name is trimmed, limited to 80 characters and must not be empty", () => {
    expect(cleanLoginName("  Maria S.  ")).toBe("Maria S.");
    expect(cleanLoginName("Ana\n\tCruz")).toBe("Ana Cruz");
    expect(cleanLoginName("   ")).toBeNull();
    expect(cleanLoginName("x".repeat(81))).toBeNull();
    expect(cleanLoginName(null)).toBeNull();
  });

  describe("attempts", () => {
    let db: Db;
    const t0 = new Date("2026-12-15T02:00:00Z");
    beforeEach(async () => {
      db = await suiteFreshDb();
    });

    it("signs in with the role of the password and the chosen name", async () => {
      expect(await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "Maria S.", password: "manager-pass" }, suiteEnv(), t0)).toEqual({ ok: true, role: "manager", name: "Maria S." });
    });

    it("refuses a missing name or password without counting a failure", async () => {
      expect(await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "", password: "owner-pass" }, suiteEnv(), t0)).toMatchObject({ ok: false });
      expect(await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "A", password: "" }, suiteEnv(), t0)).toMatchObject({ ok: false });
      expect(await db.all("select 1 from login_attempts")).toHaveLength(0);
    });

    it("five failures from one IP lock login for 15 minutes, even for the right password; other IPs are unaffected", async () => {
      for (let i = 0; i < MAX_FAILURES - 1; i++) {
        expect(await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "A", password: "wrong" }, suiteEnv(), t0)).toEqual({ ok: false, message: "Wrong password." });
      }
      const fifth = await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "A", password: "wrong" }, suiteEnv(), t0);
      expect(fifth).toEqual({ ok: false, message: "Too many wrong attempts. Login is locked for 15 minutes." });
      const locked = await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "A", password: "owner-pass" }, suiteEnv(), new Date(t0.getTime() + 60_000));
      expect(locked).toEqual({ ok: false, message: "Too many wrong attempts. Try again in 14 minutes." });
      expect(await attemptSuiteLogin(db, { ip: "2.2.2.2", name: "A", password: "owner-pass" }, suiteEnv(), t0)).toMatchObject({ ok: true, role: "owner" });
      expect(await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "A", password: "owner-pass" }, suiteEnv(), new Date(t0.getTime() + 15 * 60_000))).toMatchObject({ ok: true });
    });

    it("a successful login clears the count", async () => {
      for (let i = 0; i < MAX_FAILURES - 1; i++) await attemptSuiteLogin(db, { ip: "3.3.3.3", name: "A", password: "wrong" }, suiteEnv(), t0);
      await attemptSuiteLogin(db, { ip: "3.3.3.3", name: "A", password: "staff-pass" }, suiteEnv(), t0);
      expect(await attemptSuiteLogin(db, { ip: "3.3.3.3", name: "A", password: "wrong" }, suiteEnv(), t0)).toEqual({ ok: false, message: "Wrong password." });
    });

    it("says why when suite login is switched off, and counts nothing", async () => {
      const result = await attemptSuiteLogin(db, { ip: "1.1.1.1", name: "A", password: "owner-pass" }, suiteEnv({ SUITE_STAFF_PASSWORD: "owner-pass" }), t0);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toMatch(/^Suite login is switched off/);
    });
  });
});
