// SPEC-07 section 8, test 4, for the HR system: only the suite Owner role may
// enter. Manager and Staff are sent back to the launcher by middleware, and
// every server action and the CSV download refuse them as well.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db-core";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";
import { readSuiteConfig } from "@/lib/suite/config";
import { createSessionValue, SUITE_SESSION_COOKIE, type SuiteRole } from "@/lib/suite/session";
import { fixture } from "./helpers";

const SESSION_SECRET = "own-session-secret-for-tests-0123456789";
const SUITE_SESSION_SECRET = "suite-session-secret-for-tests-abcdefgh";
const LAUNCHER = "https://kpi.test/suite?notice=no-access";

// What a server action sees: the cookies of the request, and redirect() as a thrown signal.
const jar = new Map<string, string>();
let db: Db;
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`REDIRECT ${to}`), { digest: `NEXT_REDIRECT;${to}` });
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => {} }));
vi.mock("@/lib/db", () => ({ getDb: async () => db }));

const suiteCookie = (role: SuiteRole, env: Record<string, string | undefined> = process.env, now?: () => Date) =>
  createSessionValue({ config: readSuiteConfig("hr", env), now }, { role, name: "Test Person" });

beforeEach(() => {
  jar.clear();
  vi.stubEnv("ADMIN_PASSWORD", "the-admin-password");
  vi.stubEnv("SESSION_SECRET", SESSION_SECRET);
  vi.stubEnv("SUITE_SECRET", "suite-request-secret-for-tests-01234567");
  vi.stubEnv("SUITE_SESSION_SECRET", SUITE_SESSION_SECRET);
  vi.stubEnv("SUITE_URL_KPI", "https://kpi.test");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const PAGES = ["/", "/dashboard", "/employees", "/employees/new", "/employees/1", "/attendance", "/leave", "/reports", "/reports/download?month=2026-06", "/settings", "/integration"];

async function visit(path: string, cookies: Record<string, string>) {
  const { middleware } = await import("@/middleware");
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
  const response = await middleware(new NextRequest(`https://hr.test${path}`, { headers: cookie ? { cookie } : {} }));
  return { passed: response.headers.get("x-middleware-next") === "1", location: response.headers.get("location"), response };
}

describe("4. suite session in middleware", () => {
  it("lets the Owner role into every page", async () => {
    const cookies = { [SUITE_SESSION_COOKIE]: await suiteCookie("owner") };
    for (const path of PAGES) expect((await visit(path, cookies)).passed, path).toBe(true);
  });

  it("sends Manager and Staff back to the launcher from every page", async () => {
    for (const role of ["manager", "staff"] as const) {
      const cookies = { [SUITE_SESSION_COOKIE]: await suiteCookie(role) };
      for (const path of PAGES) {
        const result = await visit(path, cookies);
        expect(result.passed, `${role} ${path}`).toBe(false);
        expect(result.location, `${role} ${path}`).toBe(LAUNCHER);
      }
    }
  });

  it("sends Manager and Staff to this app's own login when there is no launcher", async () => {
    const cookies = { [SUITE_SESSION_COOKIE]: await suiteCookie("manager") };
    vi.stubEnv("SUITE_URL_KPI", "");
    expect((await visit("/employees", cookies)).location).toBe("https://hr.test/login");
  });

  it("still shows the login page to everyone, so the admin password keeps working as a fallback", async () => {
    expect((await visit("/login", {})).passed).toBe(true);
    expect((await visit("/login", { [SUITE_SESSION_COOKIE]: await suiteCookie("staff") })).passed).toBe(true);
  });

  it("rejects a cookie signed with the wrong secret, expired, or with an unknown role", async () => {
    const wrongSecret = await suiteCookie("owner", { ...process.env, SUITE_SESSION_SECRET: "another-session-secret-for-tests-zzzzzzzz" });
    const expired = await suiteCookie("owner", process.env, () => new Date(Date.now() - 13 * 60 * 60 * 1000));
    // An unknown role, correctly signed with the real secret.
    const body = Buffer.from(JSON.stringify({ k: "s", role: "admin", name: "Test Person", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    const { createHmac } = await import("node:crypto");
    const unknownRole = `${body}.${createHmac("sha256", SUITE_SESSION_SECRET).update(body).digest("hex")}`;
    const good = await suiteCookie("owner");
    const tampered = `${good.slice(0, -1)}${good.endsWith("0") ? "1" : "0"}`;
    for (const [label, value] of Object.entries({ wrongSecret, expired, unknownRole, tampered, garbage: "abc.def", empty: "" })) {
      for (const path of PAGES) {
        const result = await visit(path, { [SUITE_SESSION_COOKIE]: value });
        expect(result.passed, `${label} ${path}`).toBe(false);
        expect(result.location, `${label} ${path}`).toBe("https://hr.test/login");
      }
    }
  });

  it("accepts no suite session at all while SUITE_SESSION_SECRET is unset or equal to SUITE_SECRET", async () => {
    const cookies = { [SUITE_SESSION_COOKIE]: await suiteCookie("owner") };
    vi.stubEnv("SUITE_SESSION_SECRET", "");
    expect((await visit("/dashboard", cookies)).location).toBe("https://hr.test/login");
    vi.stubEnv("SUITE_SESSION_SECRET", process.env.SUITE_SECRET!);
    const same = await createSessionValue({ config: { ...readSuiteConfig("hr"), sessionSecret: process.env.SUITE_SECRET! } }, { role: "owner", name: "Test Person" });
    expect((await visit("/dashboard", { [SUITE_SESSION_COOKIE]: same })).location).toBe("https://hr.test/login");
  });

  it("keeps the app's own admin session working, with or without a suite cookie", async () => {
    const own = await createSessionToken(SESSION_SECRET);
    for (const path of PAGES) expect((await visit(path, { [SESSION_COOKIE]: own })).passed, path).toBe(true);
    // The password is the fallback for when the launcher is down: it wins over a lesser suite role.
    expect((await visit("/employees", { [SESSION_COOKIE]: own, [SUITE_SESSION_COOKIE]: await suiteCookie("staff") })).passed).toBe(true);
    expect((await visit("/employees", {})).location).toBe("https://hr.test/login");
  });

  it("keeps noindex and no-store on every answer, and leaves /api/suite/ to the signature check", async () => {
    for (const result of [await visit("/dashboard", {}), await visit("/login", {}), await visit("/dashboard", { [SUITE_SESSION_COOKIE]: await suiteCookie("manager") })]) {
      expect(result.response.headers.get("x-robots-tag")).toBe("noindex");
      expect(result.response.headers.get("cache-control")).toBe("no-store");
    }
    for (const path of ["/api/suite/health", "/api/suite/staff", "/api/suite/enter?t=x", "/api/suite/cron"]) {
      const result = await visit(path, {});
      expect(result.passed, path).toBe(true);
      expect(result.response.headers.get("x-robots-tag")).toBe("noindex");
    }
    // Only that folder: a look-alike path is still behind the login.
    expect((await visit("/api/suitex/staff", {})).passed).toBe(false);
    expect((await visit("/api/suite", {})).passed).toBe(false);
  });
});

// Every exported server action of the app, found by reading the modules, so a new action is covered without editing this test.
async function allActions(): Promise<[string, (...args: unknown[]) => Promise<unknown>][]> {
  const modules = {
    attendance: await import("@/app/(app)/attendance/actions"),
    employees: await import("@/app/(app)/employees/actions"),
    leave: await import("@/app/(app)/leave/actions"),
    settings: await import("@/app/(app)/settings/actions"),
    integration: await import("@/app/(app)/integration/actions"),
  };
  return Object.entries(modules).flatMap(([file, exports]) =>
    Object.entries(exports)
      .filter(([, value]) => typeof value === "function")
      .map(([name, value]) => [`${file}.${name}`, value as (...args: unknown[]) => Promise<unknown>] as [string, (...args: unknown[]) => Promise<unknown>]),
  );
}

describe("4. suite session in server actions and the CSV download", () => {
  beforeEach(async () => {
    db = (await fixture()).db;
  });

  it("covers every action file", async () => {
    const names = (await allActions()).map(([name]) => name);
    expect(names.length).toBeGreaterThanOrEqual(25);
    for (const file of ["attendance", "employees", "leave", "settings", "integration"]) expect(names.some((n) => n.startsWith(`${file}.`)), file).toBe(true);
  });

  it("rejects Manager, Staff, a bad cookie and no cookie in every action, before anything is read or changed", async () => {
    const before = JSON.stringify(await db.all("SELECT * FROM audit_log"));
    const cases: Record<string, { cookie: string | null; to: string }> = {
      manager: { cookie: await suiteCookie("manager"), to: LAUNCHER },
      staff: { cookie: await suiteCookie("staff"), to: LAUNCHER },
      wrongSecret: { cookie: await suiteCookie("owner", { ...process.env, SUITE_SESSION_SECRET: "another-session-secret-for-tests-zzzzzzzz" }), to: "/login" },
      expired: { cookie: await suiteCookie("owner", process.env, () => new Date(Date.now() - 13 * 60 * 60 * 1000)), to: "/login" },
      none: { cookie: null, to: "/login" },
    };
    for (const [label, c] of Object.entries(cases)) {
      jar.clear();
      if (c.cookie) jar.set(SUITE_SESSION_COOKIE, c.cookie);
      for (const [name, action] of await allActions()) {
        await expect(action(1, 1, 2026, { ok: true, message: "" }, new FormData()), `${label} ${name}`).rejects.toThrow(`REDIRECT ${c.to}`);
      }
    }
    expect(JSON.stringify(await db.all("SELECT * FROM audit_log"))).toBe(before);
  });

  it("lets the Owner role and the admin password use the actions", async () => {
    const { saveGeneralAction } = await import("@/app/(app)/settings/actions");
    const form = () => {
      const data = new FormData();
      data.set("company_name", "Villa Test");
      data.set("late_grace_mins", "5");
      return data;
    };
    jar.set(SUITE_SESSION_COOKIE, await suiteCookie("owner"));
    expect(await saveGeneralAction({ ok: true, message: "" }, form())).toMatchObject({ ok: true });
    jar.clear();
    jar.set(SESSION_COOKIE, await createSessionToken(SESSION_SECRET));
    expect(await saveGeneralAction({ ok: true, message: "" }, form())).toMatchObject({ ok: true });
  });

  it("gives the CSV download to the Owner role only", async () => {
    const { GET } = await import("@/app/(app)/reports/download/route");
    const ask = () => GET(new NextRequest("https://hr.test/reports/download?month=2026-06"));
    for (const role of ["manager", "staff"] as const) {
      jar.clear();
      jar.set(SUITE_SESSION_COOKIE, await suiteCookie(role));
      const refused = await ask();
      expect(refused.status).toBe(307);
      expect(refused.headers.get("location")).toBe(LAUNCHER);
      expect(await refused.text()).toBe("");
    }
    jar.clear();
    const signedOut = await ask();
    expect(signedOut.headers.get("location")).toBe("https://hr.test/login");
    jar.set(SUITE_SESSION_COOKIE, await suiteCookie("owner"));
    const allowed = await ask();
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("content-type")).toContain("text/csv");
    expect(allowed.headers.get("cache-control")).toBe("no-store");
  });

  it("enter route: an Owner token sets this app's cookie; Manager and Staff tokens set nothing and go back to the launcher", async () => {
    const { enterRoute } = await import("@/lib/suite/routes");
    const { createEnterToken } = await import("@/lib/suite/session");
    const { defineSuite } = await import("@/lib/suite/suite");
    const { ENTER_OPTIONS } = await import("@/lib/access");
    const { suiteDb } = await import("@/lib/suite-db");
    const suite = defineSuite({ app: "hr", version: "0", db: () => suiteDb(db) });
    const enter = enterRoute(suite, ENTER_OPTIONS);
    const token = (role: SuiteRole, target: "hr" | "stock" = "hr") => createEnterToken({ config: readSuiteConfig("kpi") }, { role, name: "Test Person", target });
    const go = async (t: string) => enter(new Request(`https://hr.test/api/suite/enter?t=${encodeURIComponent(t)}`));

    const ownerToken = await token("owner");
    const owner = await go(ownerToken);
    expect(owner.headers.get("location")).toBe("https://hr.test/dashboard");
    const cookie = owner.headers.get("set-cookie")!;
    expect(cookie).toContain(`${SUITE_SESSION_COOKIE}=`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    // The cookie it sets is accepted by middleware.
    expect((await visit("/employees", { [SUITE_SESSION_COOKIE]: cookie.split(";")[0].split("=").slice(1).join("=") })).passed).toBe(true);
    // A token works once.
    const again = await go(ownerToken);
    expect(again.headers.get("set-cookie")).toBeNull();
    expect(again.headers.get("location")).toBe("https://kpi.test/suite?notice=link-expired");

    for (const role of ["manager", "staff"] as const) {
      const refused = await go(await token(role));
      expect(refused.headers.get("set-cookie")).toBeNull();
      expect(refused.headers.get("location")).toBe(LAUNCHER);
    }
    // A token made for another app is refused.
    const other = await go(await token("owner", "stock"));
    expect(other.headers.get("set-cookie")).toBeNull();
  });
});
