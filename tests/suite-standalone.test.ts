import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db-core";
import { createEnquiry } from "@/lib/enquiries";
import { seed } from "@/lib/seed";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";
import { emptyDb } from "./helpers";
import { outbox, OWN_SECRET, signedRequest, stubFetch, suiteEnv, type Call } from "./suite-helpers";

// SPEC-07 section 8 test 15, "standing alone": with every SUITE_URL_* unset
// the app's original test suite passes unchanged and no page makes an
// outbound request.

const jar = new Map<string, string>();
let db: Db;
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`redirect ${to}`), { digest: `NEXT_REDIRECT;${to}` });
  },
  notFound: () => {
    throw Object.assign(new Error("not found"), { digest: "NEXT_NOT_FOUND" });
  },
}));
vi.mock("@/lib/db", () => ({ getDb: async () => db }));

const NOW = new Date("2026-12-15T02:00:00Z");
let calls: Call[];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the original tests are untouched", () => {
  it("none of the nine original test files (85 tests) has been changed since the integration began", () => {
    const original = ["auth", "availability", "bookings", "packages", "payments", "pricing", "schema", "seed"].map((n) => `tests/${n}.test.ts`).concat("tests/helpers.ts");
    // da34a34 is the last commit before SPEC-07 ("Step 10: README, final acceptance pass").
    const changed = execFileSync("git", ["diff", "--name-only", "da34a34", "--", ...original], { encoding: "utf8" }).trim();
    expect(changed).toBe("");
  });
});

// Run twice: with no suite variables at all, and with the secrets set but no address.
describe.each([
  ["no suite variable is set", false],
  ["the secrets are set but no SUITE_URL_*", true],
])("standing alone: %s", (_label, secrets) => {
  beforeEach(async () => {
    suiteEnv({ urls: false, secrets });
    vi.stubEnv("CRON_SECRET", "cron-secret-for-tests");
    calls = stubFetch(() => {
      throw new Error("an outbound request was made");
    });
    jar.clear();
    jar.set(SESSION_COOKIE, await createSessionToken(OWN_SECRET));
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    db = await emptyDb();
    // The seed runs every kind of change: bookings confirmed, cancelled and completed, payments verified and rejected.
    await seed(db, NOW);
    await createEnquiry(db, { name: "Juana Sample", mobile: "09171234567", occasion: "Birthday", preferred_date: "2026-12-20", guests: 40, message: "Hello" }, NOW);
  });

  it("a full set of booking changes queues nothing for anyone", async () => {
    expect(await outbox(db)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("no page makes an outbound request", async () => {
    const booking = (await db.get<{ id: number; code: string }>("select id, code from bookings where status = 'confirmed' order by id limit 1"))!;
    const pkg = (await db.get<{ id: number; code: string }>("select id, code from packages order by id limit 1"))!;
    const today = "2026-12-15";
    const pages: [string, Record<string, unknown>][] = [
      ["@/app/admin/(console)/page", {}],
      ["@/app/admin/(console)/today/page", {}],
      ["@/app/admin/(console)/calendar/page", { searchParams: Promise.resolve({ day: today }) }],
      ["@/app/admin/(console)/calendar/page", { searchParams: Promise.resolve({}) }],
      ["@/app/admin/(console)/bookings/page", { searchParams: Promise.resolve({}) }],
      ["@/app/admin/(console)/bookings/new/page", { searchParams: Promise.resolve({ enquiry: "1" }) }],
      ["@/app/admin/(console)/bookings/[id]/page", { params: Promise.resolve({ id: String(booking.id) }) }],
      ["@/app/admin/(console)/enquiries/page", { searchParams: Promise.resolve({}) }],
      ["@/app/admin/(console)/packages/page", {}],
      ["@/app/admin/(console)/packages/[id]/page", { params: Promise.resolve({ id: String(pkg.id) }) }],
      ["@/app/admin/(console)/settings/page", {}],
      ["@/app/admin/(console)/layout", { children: null }],
      ["@/app/admin/login/page", {}],
      ["@/app/integration/layout", { children: null }],
      ["@/app/integration/page", {}],
      ["@/app/(site)/page", {}],
      ["@/app/(site)/packages/page", {}],
      ["@/app/(site)/packages/[code]/page", { params: Promise.resolve({ code: pkg.code }) }],
      ["@/app/(site)/availability/page", { searchParams: Promise.resolve({}) }],
      ["@/app/(site)/book/page", { searchParams: Promise.resolve({ package: pkg.code }) }],
      ["@/app/(site)/contact/page", {}],
      ["@/app/(site)/rules/page", {}],
      ["@/app/(site)/privacy/page", {}],
      ["@/app/(site)/promos/page", {}],
    ];
    for (const [path, props] of pages) {
      const page = (await import(/* @vite-ignore */ path)).default as (props: unknown) => unknown;
      const rendered = await page(props);
      expect(rendered, path).toBeTruthy();
    }
    // Anything a page scheduled for "after the response" has had time to run.
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual([]);
    expect(await outbox(db)).toEqual([]);
  });

  it("the integration page shows no neighbours and checks nobody; its buttons send nothing", async () => {
    const { suite } = await import("@/lib/suite-app");
    const status = await suite.status({ check: true });
    expect(status.neighbours).toEqual([]);
    expect(status).toMatchObject({ pending: 0, failed: 0, sent: [], received: [] });
    expect(await suite.failedEvents()).toBe(0);
    const actions = await import("@/app/integration/actions");
    await actions.retryNowAction({ ok: true, message: "" }, new FormData());
    const form = new FormData();
    form.set("target", "stock");
    expect((await actions.sendTestAction({ ok: true, message: "" }, form)).ok).toBe(false);
    await suite.drain();
    expect(calls).toEqual([]);
  });

  it("staff actions work as before and send nothing", async () => {
    const actions = await import("@/app/admin/(console)/actions");
    const pending = (await db.get<{ id: number; booking_id: number }>("select p.id, p.booking_id from payments p join bookings b on b.id = p.booking_id where p.status = 'submitted' and b.status = 'pending' order by p.id limit 1"))!;
    const form = new FormData();
    form.set("paymentId", String(pending.id));
    expect(await actions.verifyPaymentAction({ ok: true, message: "" }, form)).toEqual({ ok: true, message: "Payment verified." });
    form.set("bookingId", String(pending.booking_id));
    form.set("reason", "Guest asked to cancel.");
    expect((await actions.cancelBookingAction({ ok: true, message: "" }, form)).ok).toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual([]);
    expect(await outbox(db)).toEqual([]);
  });

  it("the cron run and a signed request from outside reach nobody", async () => {
    const cron = (await import("@/app/api/suite/cron/route")).GET;
    const run = await cron(new Request("https://book.test/api/suite/cron", { headers: { authorization: "Bearer cron-secret-for-tests" } }));
    expect(run.status).toBe(200);
    expect(await run.json()).toMatchObject({ sent: 0, failed: 0 });
    const health = (await import("@/app/api/suite/health/route")).GET;
    const response = await health(await signedRequest("kpi", "GET", "/api/suite/health"));
    // With SUITE_SECRET unset every integration request is refused; with it set, health answers.
    expect(response.status).toBe(secrets ? 200 : 401);
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual([]);
  });
});

describe("every /api/suite/ endpoint refuses a request with no signature or a wrong one", () => {
  it("gets 401 and nothing else", async () => {
    suiteEnv();
    stubFetch();
    db = await emptyDb();
    const routes: [string, "GET" | "POST", string][] = [
      ["health", "GET", "/api/suite/health"],
      ["events", "POST", "/api/suite/events"],
      ["cron", "GET", "/api/suite/cron"],
      ["packages", "GET", "/api/suite/packages"],
      ["availability", "GET", "/api/suite/availability?date=2026-12-20"],
      ["enquiries", "POST", "/api/suite/enquiries"],
      ["kpi", "GET", "/api/suite/kpi?week=2026-12-07"],
      ["summary", "GET", "/api/suite/summary"],
    ];
    for (const [name, method, path] of routes) {
      const mod = (await import(/* @vite-ignore */ `@/app/api/suite/${name}/route`)) as Record<string, (r: Request) => Promise<Response>>;
      const body = method === "POST" ? "{}" : undefined;
      const unsigned = await mod[method](new Request(`https://book.test${path}`, { method, body }));
      expect(unsigned.status, `${name} unsigned`).toBe(401);
      expect(await unsigned.json()).toEqual({ error: "unauthorized" });
      const wrong = await mod[method](await signedRequest("kpi", method, path, body ?? "", "another-secret-0123456789-abcdefghijkl"));
      expect(wrong.status, `${name} wrong secret`).toBe(401);
      expect(await wrong.json()).toEqual({ error: "unauthorized" });
    }
    // And with SUITE_SECRET unset on this app, even a well-signed request is refused.
    const good = await signedRequest("kpi", "GET", "/api/suite/summary");
    suiteEnv({ secrets: false });
    expect((await (await import("@/app/api/suite/summary/route")).GET(good)).status).toBe(401);
  });

  it("the enter link refuses a token that is missing, forged, for another app or already used", async () => {
    suiteEnv();
    db = await emptyDb();
    const enter = (await import("@/app/api/suite/enter/route")).GET;
    const { createEnterToken } = await import("@/lib/suite/session");
    const { readSuiteConfig } = await import("@/lib/suite/config");
    const launcher = { config: readSuiteConfig("kpi") };
    const go = async (token: string | null) => {
      const response = await enter(new Request(`https://book.test/api/suite/enter${token === null ? "" : `?t=${encodeURIComponent(token)}`}`));
      return { location: response.headers.get("location"), cookie: response.headers.get("set-cookie") };
    };
    expect(await go(null)).toEqual({ location: "https://kpi.test/suite?notice=link-expired", cookie: null });
    expect((await go("abc.def")).cookie).toBeNull();
    expect((await go(await createEnterToken(launcher, { role: "owner", name: "Liza B.", target: "stock" }))).cookie).toBeNull();
    const staff = await createEnterToken(launcher, { role: "staff", name: "Liza B.", target: "book" });
    const first = await go(staff);
    expect(first.location).toBe("https://book.test/admin/today");
    expect(first.cookie).toMatch(/^suite_session=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=43200$/);
    expect(await go(staff)).toEqual({ location: "https://kpi.test/suite?notice=link-expired", cookie: null }); // works once
    expect((await go(await createEnterToken(launcher, { role: "manager", name: "Jose R.", target: "book" }))).location).toBe("https://book.test/admin");
    // With no launcher address, a bad token goes to this app's own login.
    suiteEnv({ urls: false });
    expect((await go("abc.def")).location).toBe("https://book.test/admin/login");
  });
});
